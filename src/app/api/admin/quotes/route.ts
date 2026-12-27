import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoicesTable, quoteRequestsTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { isMotelManagerRole, readSession } from "@/lib/staff-auth";
import { quoteRequestIdFromInvoiceLines } from "@/lib/invoice-pdf";
import { malawiYear, nowDate } from "@/lib/time";
import { revalidateLiveContent } from "@/lib/revalidate";

export const dynamic = "force-dynamic";

const QUOTE_STATUSES = ["requested", "quoted", "accepted", "declined"] as const;

type QuoteInvoiceLine = {
  roomType: string;
  quantity: number;
  guestsPerRoom: number;
  nights: number;
  subtotal: number;
  taxAmount: number;
  total: number;
};

function parseQuoteInvoiceLines(raw: string): QuoteInvoiceLine[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const lines: QuoteInvoiceLine[] = [];
    for (const value of parsed) {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const line = value as Record<string, unknown>;
      if (
        typeof line.roomType !== "string" || !line.roomType.trim() ||
        !Number.isSafeInteger(line.quantity) || (line.quantity as number) < 1 ||
        !Number.isSafeInteger(line.guestsPerRoom) || (line.guestsPerRoom as number) < 1 ||
        !Number.isSafeInteger(line.nights) || (line.nights as number) < 1 ||
        !Number.isSafeInteger(line.subtotal) || (line.subtotal as number) < 0 ||
        !Number.isSafeInteger(line.taxAmount) || (line.taxAmount as number) < 0 ||
        !Number.isSafeInteger(line.total) || (line.total as number) < 0
      ) return null;
      lines.push({
        roomType: line.roomType.trim(),
        quantity: line.quantity as number,
        guestsPerRoom: line.guestsPerRoom as number,
        nights: line.nights as number,
        subtotal: line.subtotal as number,
        taxAmount: line.taxAmount as number,
        total: line.total as number,
      });
    }
    return lines;
  } catch (error) {
    console.error("Quote room breakdown is invalid JSON.", error);
    return null;
  }
}

function stayNights(checkIn: string, checkOut: string) {
  const arrival = Date.parse(`${checkIn}T00:00:00Z`);
  const departure = Date.parse(`${checkOut}T00:00:00Z`);
  if (!Number.isFinite(arrival) || !Number.isFinite(departure)) return 0;
  return Math.round((departure - arrival) / 86_400_000);
}

export async function GET(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });
  try {
    const quotes = await db.select().from(quoteRequestsTable).orderBy(desc(quoteRequestsTable.createdAt));
    const quoteNumbers = quotes.map((quote) => quote.quoteNumber);
    const linkedInvoices = quoteNumbers.length
      ? await db.select({
        bookingRef: invoicesTable.bookingRef,
        id: invoicesTable.id,
        invoiceNumber: invoicesTable.invoiceNumber,
        status: invoicesTable.status,
        issuedAt: invoicesTable.issuedAt,
        lineItemsJson: invoicesTable.lineItemsJson,
      }).from(invoicesTable).where(inArray(invoicesTable.bookingRef, quoteNumbers))
      : [];
    const invoiceByQuoteId = new Map(linkedInvoices.flatMap((invoice) => {
      const quoteRequestId = quoteRequestIdFromInvoiceLines(invoice.lineItemsJson);
      return quoteRequestId ? [[quoteRequestId, invoice] as const] : [];
    }));
    return NextResponse.json({
      quotes: quotes.map((quote) => ({ ...quote, invoice: invoiceByQuoteId.get(quote.id) ?? null })),
    });
  } catch (error) {
    console.error("Loading quote requests failed:", error);
    return NextResponse.json({ error: "Could not load quote requests." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });

  try {
    const body = (await request.json()) as { id?: string };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) return NextResponse.json({ error: "Quote request id is required." }, { status: 400 });

    const result = await db.transaction(async (tx) => {
      const [quote] = await tx.select().from(quoteRequestsTable)
        .where(eq(quoteRequestsTable.id, id))
        .limit(1)
        .for("update");
      if (!quote) return { error: "Quote request not found.", status: 404 as const };

      const [existingInvoice] = await tx.select().from(invoicesTable)
        .where(eq(invoicesTable.bookingRef, quote.quoteNumber))
        .limit(1);
      if (existingInvoice) {
        if (quoteRequestIdFromInvoiceLines(existingInvoice.lineItemsJson) === quote.id) {
          return { invoice: existingInvoice, alreadyExists: true, quote };
        }
        return { error: "An invoice already uses this quote reference. Resolve the reference conflict before issuing another.", status: 409 as const };
      }
      if (quote.status !== "accepted") {
        return { error: "Mark this quote as accepted before issuing its pro-forma invoice.", status: 409 as const };
      }

      const lines = parseQuoteInvoiceLines(quote.roomLinesJson);
      const nights = stayNights(quote.checkIn, quote.checkOut);
      if (
        !lines || nights < 1 ||
        lines.reduce((sum, line) => sum + line.quantity, 0) !== quote.roomsCount ||
        lines.reduce((sum, line) => sum + line.quantity * line.guestsPerRoom, 0) !== quote.guestsCount ||
        lines.some((line) => line.nights !== nights) ||
        lines.reduce((sum, line) => sum + line.subtotal, 0) !== quote.subtotal ||
        lines.reduce((sum, line) => sum + line.taxAmount, 0) !== quote.taxAmount ||
        lines.reduce((sum, line) => sum + line.total, 0) !== quote.totalAmount
      ) {
        return { error: "The saved room breakdown does not match this quote. Review the request before issuing an invoice.", status: 409 as const };
      }

      const issuedAt = nowDate();
      const invoiceNumber = `INV-${malawiYear(issuedAt)}-${randomUUID().slice(0, 8).toUpperCase()}`;
      const roomCategories = [...new Set(lines.map((line) => line.roomType))];
      const lineItemsJson = JSON.stringify(lines.map((line) => ({
        description: `${line.roomType} · ${line.guestsPerRoom} guest${line.guestsPerRoom === 1 ? "" : "s"} per room · ${line.nights} night${line.nights === 1 ? "" : "s"}`,
        qty: line.quantity,
        quantityLabel: `${line.quantity} room${line.quantity === 1 ? "" : "s"}`,
        unitPrice: Math.round(line.subtotal / line.quantity),
        amount: line.subtotal,
        guestsPerRoom: line.guestsPerRoom,
        category: "room",
        quoteRequestId: quote.id,
      })));
      const [invoice] = await tx.insert(invoicesTable).values({
        id: randomUUID(),
        invoiceNumber,
        bookingId: null,
        bookingRef: quote.quoteNumber,
        guestName: `${quote.companyName ? `${quote.companyName} — ` : ""}${quote.contactName}`.slice(0, 160),
        guestEmail: quote.contactEmail,
        guestPhone: quote.contactPhone,
        roomType: `Group stay (${roomCategories.length} room ${roomCategories.length === 1 ? "category" : "categories"})`,
        checkIn: quote.checkIn,
        checkOut: quote.checkOut,
        nights,
        subtotal: quote.subtotal,
        extrasTotal: 0,
        taxAmount: quote.taxAmount,
        taxInclusive: quote.taxInclusive,
        totalAmount: quote.totalAmount,
        amountPaid: 0,
        balanceDue: quote.totalAmount,
        status: "proforma",
        lineItemsJson,
        paymentInstructions: `Pro-forma for quote ${quote.quoteNumber}. Room availability must be confirmed by Sunrise Motel.`,
        sentToEmail: null,
        sentAt: null,
        issuedAt,
      }).returning();
      return { invoice, alreadyExists: false, quote };
    });

    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    if (!result.alreadyExists) {
      revalidateLiveContent();
      await logAudit({
        action: "quote.invoice_created",
        entity: "invoice",
        entityId: result.invoice.id,
        reference: result.quote.quoteNumber,
        summary: `${user.name} issued pro-forma ${result.invoice.invoiceNumber} for accepted quote ${result.quote.quoteNumber}.`,
        actor: "manager",
        actorLabel: `${user.staffCode} — ${user.name}`,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        ip: clientIp(request),
        metadata: {
          quoteRequestId: result.quote.id,
          invoiceNumber: result.invoice.invoiceNumber,
          roomCount: result.quote.roomsCount,
          totalAmount: result.quote.totalAmount,
        },
      });
    }
    return NextResponse.json({ invoice: result.invoice, alreadyExists: result.alreadyExists }, { status: result.alreadyExists ? 200 : 201 });
  } catch (error) {
    console.error("Creating quote pro-forma invoice failed:", error);
    return NextResponse.json({ error: "Could not create the quote pro-forma invoice." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });
  try {
    const body = (await request.json()) as { id?: string; status?: string };
    const id = (body.id ?? "").trim();
    const status = body.status;
    if (!id) return NextResponse.json({ error: "Quote request id is required." }, { status: 400 });
    if (!QUOTE_STATUSES.includes(status as (typeof QUOTE_STATUSES)[number])) {
      return NextResponse.json({ error: "Choose a valid quote status." }, { status: 400 });
    }
    const [existing] = await db.select().from(quoteRequestsTable).where(eq(quoteRequestsTable.id, id)).limit(1);
    if (!existing) return NextResponse.json({ error: "Quote request not found." }, { status: 404 });
    const [quote] = await db.update(quoteRequestsTable)
      .set({ status: status as (typeof QUOTE_STATUSES)[number], updatedAt: new Date() })
      .where(eq(quoteRequestsTable.id, id))
      .returning();
    revalidateLiveContent();
    await logAudit({
      action: "quote.status_changed",
      entity: "quote",
      entityId: quote.id,
      reference: quote.quoteNumber,
      summary: `${user.name} changed ${quote.quoteNumber} from ${existing.status} to ${quote.status}.`,
      actor: "manager",
      actorLabel: `${user.staffCode} — ${user.name}`,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      ip: clientIp(request),
      metadata: { previousStatus: existing.status, status: quote.status },
    });
    return NextResponse.json({ quote });
  } catch (error) {
    console.error("Updating quote status failed:", error);
    return NextResponse.json({ error: "Could not update quote status." }, { status: 500 });
  }
}
