import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoicesTable, paymentsTable, quoteRequestsTable, roomTypeRatesTable, roomTypesTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { isManagerRole, readSession } from "@/lib/staff-auth";
import { buildInvoicePdf, parseExtras, parseInvoiceLineItems, quoteRequestIdFromInvoiceLines } from "@/lib/invoice-pdf";
import { inviteGuestProfile } from "@/lib/guest-invitations";
import { corporateInvoiceEmail, sendInvoiceEmail } from "@/lib/mail";
import { malawiYear, nowDate } from "@/lib/time";
import { revalidateLiveContent } from "@/lib/revalidate";
import { calculateStayQuote, calculateVat } from "@/lib/pricing";

export const dynamic = "force-dynamic";

const QUOTE_STATUSES = ["requested", "quoted", "accepted", "declined"] as const;
const PAYMENT_CHANNELS = ["cash", "bank", "airtel_money", "tnm_mpamba", "other"] as const;
type QuotePaymentSummary = Pick<
  typeof paymentsTable.$inferSelect,
  "id" | "amount" | "channel" | "txnRef" | "status" | "verifiedByLabel" | "verifiedAt" | "createdAt" | "note"
>;

type QuoteInvoiceLine = {
  kind: "room" | "meal" | "custom";
  roomType?: string;
  quantity: number;
  guestsPerRoom?: number;
  nights: number;
  subtotal: number;
  taxAmount: number;
  total: number;
  name?: string;
  mealPeriod?: string;
  roomTypeId?: string;
  menuItemId?: string;
  taxRateBp?: number;
  unitPrice?: number;
  servingsPerDay?: number;
};

function parseQuoteInvoiceLines(raw: string): QuoteInvoiceLine[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const lines: QuoteInvoiceLine[] = [];
    for (const value of parsed) {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const line = value as Record<string, unknown>;
      const kind = line.kind === "meal" ? "meal" : line.kind === "custom" ? "custom" : "room";
      if (!Number.isSafeInteger(line.quantity) || (line.quantity as number) < 1 ||
          !Number.isSafeInteger(line.nights) || (line.nights as number) < 1 ||
          !Number.isSafeInteger(line.subtotal) || (line.subtotal as number) < 0 ||
          !Number.isSafeInteger(line.taxAmount) || (line.taxAmount as number) < 0 ||
          !Number.isSafeInteger(line.total) || (line.total as number) < 0) return null;
      if (kind === "room" && (
        typeof line.roomType !== "string" || !line.roomType.trim() ||
        !Number.isSafeInteger(line.guestsPerRoom) || (line.guestsPerRoom as number) < 1
      )) return null;
      if (kind !== "room" && (
        typeof line.name !== "string" || !line.name.trim() ||
        !Number.isSafeInteger(line.unitPrice) || (line.unitPrice as number) < 0 ||
        (kind === "meal" && (
          !["breakfast", "lunch", "dinner"].includes(String(line.mealPeriod)) ||
          !Number.isSafeInteger(line.servingsPerDay) || (line.servingsPerDay as number) < 1
        ))
      )) return null;
      lines.push({
        kind,
        ...(kind === "room" ? { roomType: String(line.roomType).trim(), guestsPerRoom: line.guestsPerRoom as number } : {
          name: String(line.name).trim(),
          unitPrice: line.unitPrice as number,
          ...(kind === "meal" ? { mealPeriod: String(line.mealPeriod), servingsPerDay: line.servingsPerDay as number } : {}),
        }),
        ...(typeof line.roomTypeId === "string" ? { roomTypeId: line.roomTypeId } : {}),
        ...(typeof line.menuItemId === "string" ? { menuItemId: line.menuItemId } : {}),
        ...(Number.isSafeInteger(line.taxRateBp) ? { taxRateBp: line.taxRateBp as number } : {}),
        quantity: line.quantity as number,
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

function invoiceLineItems(quoteId: string, lines: QuoteInvoiceLine[], nights: number) {
  return JSON.stringify(lines.map((line) => {
    if (line.kind === "meal") {
      return {
        description: `${line.mealPeriod![0].toUpperCase()}${line.mealPeriod!.slice(1)} · ${line.name} · ${nights} day${nights === 1 ? "" : "s"}`,
        qty: line.quantity,
        quantityLabel: `${line.quantity} serving${line.quantity === 1 ? "" : "s"}`,
        unitPrice: line.unitPrice,
        amount: line.subtotal,
        category: "meal",
        quoteRequestId: quoteId,
      };
    }
    if (line.kind === "custom") {
      return {
        description: line.name!,
        qty: line.quantity,
        quantityLabel: `${line.quantity} item${line.quantity === 1 ? "" : "s"}`,
        unitPrice: line.unitPrice,
        amount: line.subtotal,
        category: "other",
        quoteRequestId: quoteId,
      };
    }
    return {
      description: `${line.roomType} · ${line.guestsPerRoom} guest${line.guestsPerRoom === 1 ? "" : "s"} per room · ${nights} night${nights === 1 ? "" : "s"}`,
      qty: line.quantity,
      quantityLabel: `${line.quantity} room${line.quantity === 1 ? "" : "s"}`,
      unitPrice: Math.round(line.subtotal / line.quantity),
      amount: line.subtotal,
      guestsPerRoom: line.guestsPerRoom,
      category: "room",
      quoteRequestId: quoteId,
    };
  }));
}

function revisedInvoiceValues(
  existing: typeof invoicesTable.$inferSelect,
  quote: typeof quoteRequestsTable.$inferSelect,
  checkOut: string,
  nights: number,
  subtotal: number,
  taxAmount: number,
  totalAmount: number,
  linesJson: string,
) {
  const issuedAt = nowDate();
  return {
    id: randomUUID(),
    invoiceNumber: `INV-${malawiYear(issuedAt)}-${randomUUID().slice(0, 8).toUpperCase()}`,
    bookingId: null,
    bookingRef: quote.quoteNumber,
    guestName: (quote.companyName || quote.contactName).slice(0, 160),
    guestEmail: quote.contactEmail,
    guestPhone: quote.contactPhone,
    roomType: existing.roomType,
    checkIn: quote.checkIn,
    checkOut,
    nights,
    subtotal,
    extrasTotal: 0,
    taxAmount,
    taxRateBp: existing.taxRateBp,
    taxInclusive: quote.taxInclusive,
    totalAmount,
    amountPaid: 0,
    balanceDue: totalAmount,
    status: "proforma",
    lineItemsJson: linesJson,
    paymentInstructions: existing.paymentInstructions,
    sentToEmail: null,
    sentAt: null,
    issuedAt,
    createdAt: issuedAt,
  };
}

async function extendAcceptedQuote(id: string, extraNights: number) {
  return db.transaction(async (tx) => {
    const [quote] = await tx.select().from(quoteRequestsTable)
      .where(eq(quoteRequestsTable.id, id))
      .limit(1)
      .for("update");
    if (!quote) return { error: "Quote request not found.", status: 404 as const };
    if (quote.status !== "accepted") return { error: "Accept this corporate quote before extending the stay.", status: 409 as const };

    const existingLines = parseQuoteInvoiceLines(quote.roomLinesJson);
    if (!existingLines || existingLines.some((line) =>
      line.kind === "room" ? !line.roomTypeId : line.kind === "meal"
        ? !line.menuItemId || !line.mealPeriod || line.unitPrice === undefined || !line.servingsPerDay
        : line.unitPrice === undefined,
    )) {
      return { error: "This older quote has no complete rate references for a safe extension. Create a revised quote instead.", status: 409 as const };
    }

    const nextCheckOutDate = new Date(`${quote.checkOut}T12:00:00Z`);
    nextCheckOutDate.setUTCDate(nextCheckOutDate.getUTCDate() + extraNights);
    const checkOut = nextCheckOutDate.toISOString().slice(0, 10);
    const nights = stayNights(quote.checkIn, checkOut);
    if (nights > 365) return { error: "A quote cannot exceed 365 nights.", status: 400 as const };
    const roomIds = [...new Set(existingLines.filter((line) => line.kind === "room").map((line) => line.roomTypeId!))];
    const [roomTypes, rates] = await Promise.all([
      tx.select().from(roomTypesTable).where(inArray(roomTypesTable.id, roomIds)),
      tx.select().from(roomTypeRatesTable).where(inArray(roomTypeRatesTable.roomTypeId, roomIds)),
    ]);
    const refreshedLines: QuoteInvoiceLine[] = [];
    for (const line of existingLines) {
      if (line.kind === "room") {
        const room = roomTypes.find((row) => row.id === line.roomTypeId);
        if (!room || !room.isActive) return { error: "A room type on this quote is no longer available. Review it before extending.", status: 409 as const };
        const estimate = calculateStayQuote({
          room,
          rates: rates.filter((rate) => rate.roomTypeId === room.id),
          checkIn: quote.checkIn,
          checkOut,
          guests: line.guestsPerRoom ?? 1,
          taxInclusive: quote.taxInclusive,
        });
        if (!estimate.meetsMinimumNights) return { error: `${room.name} requires at least ${estimate.minimumNights} night(s).`, status: 409 as const };
        refreshedLines.push({
          ...line,
          roomType: room.name,
          nights,
          nightlySubtotalPerRoom: estimate.nightlySubtotal,
          subtotalPerRoom: estimate.subtotal,
          taxPerRoom: estimate.taxAmount,
          totalPerRoom: estimate.total,
          subtotal: estimate.subtotal * line.quantity,
          taxAmount: estimate.taxAmount * line.quantity,
          total: estimate.total * line.quantity,
          nightlyRates: estimate.nightly,
        } as QuoteInvoiceLine);
      } else if (line.kind === "meal") {
        const quantity = line.servingsPerDay! * nights;
        const tax = calculateVat(quantity * line.unitPrice!, line.taxRateBp ?? 1750, quote.taxInclusive);
        refreshedLines.push({
          ...line,
          nights,
          quantity,
          subtotal: quantity * line.unitPrice!,
          taxAmount: tax.taxAmount,
          total: tax.totalAmount,
        });
      } else {
        refreshedLines.push({ ...line, nights });
      }
    }

    const subtotal = refreshedLines.reduce((sum, line) => sum + line.subtotal, 0);
    const taxAmount = refreshedLines.reduce((sum, line) => sum + line.taxAmount, 0);
    const totalAmount = refreshedLines.reduce((sum, line) => sum + line.total, 0);
    const [invoice] = await tx.select().from(invoicesTable)
      .where(eq(invoicesTable.bookingRef, quote.quoteNumber))
      .orderBy(desc(invoicesTable.issuedAt))
      .limit(1);
    const linkedInvoice = invoice && quoteRequestIdFromInvoiceLines(invoice.lineItemsJson) === quote.id ? invoice : null;
    if (linkedInvoice && (linkedInvoice.status === "cancelled" || linkedInvoice.amountPaid > 0)) {
      return { error: "The linked invoice is cancelled or has payments. A manager must review its balance before extending.", status: 409 as const };
    }

    const [updatedQuote] = await tx.update(quoteRequestsTable).set({
      checkOut,
      roomLinesJson: JSON.stringify(refreshedLines),
      subtotal,
      taxAmount,
      totalAmount,
      roomsCount: refreshedLines.filter((line) => line.kind === "room").reduce((sum, line) => sum + line.quantity, 0),
      guestsCount: refreshedLines.filter((line) => line.kind === "room").reduce((sum, line) => sum + line.quantity * (line.guestsPerRoom ?? 0), 0),
      validUntil: new Date(nowDate().getTime() + 14 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(),
    }).where(eq(quoteRequestsTable.id, quote.id)).returning();

    let updatedInvoice = linkedInvoice;
    if (linkedInvoice) {
      const roomLines = refreshedLines.filter((line) => line.kind === "room");
      const lineItemsJson = invoiceLineItems(quote.id, refreshedLines, nights);
      await tx.update(invoicesTable).set({ status: "cancelled" }).where(eq(invoicesTable.id, linkedInvoice.id));
      [updatedInvoice] = await tx.insert(invoicesTable).values({
        ...revisedInvoiceValues(linkedInvoice, quote, checkOut, nights, subtotal, taxAmount, totalAmount, lineItemsJson),
        roomType: `Corporate stay (${[...new Set(roomLines.map((line) => line.roomType))].length} room categories)`,
      }).returning();
    }
    return { quote: updatedQuote, invoice: updatedInvoice, addedNights: extraNights, totalNights: nights };
  });
}

async function reviseQuoteLine(id: string, action: "add_custom" | "remove", input: {
  lineIndex?: number;
  description?: string;
  quantity?: number;
  unitPrice?: number;
}) {
  return db.transaction(async (tx) => {
    const [quote] = await tx.select().from(quoteRequestsTable)
      .where(eq(quoteRequestsTable.id, id))
      .limit(1)
      .for("update");
    if (!quote) return { error: "Quote request not found.", status: 404 as const };
    if (quote.status === "declined") return { error: "A declined quote cannot be edited.", status: 409 as const };
    const lines = parseQuoteInvoiceLines(quote.roomLinesJson);
    if (!lines) return { error: "This quote has no valid item breakdown to edit.", status: 409 as const };

    if (action === "remove") {
      if (!Number.isSafeInteger(input.lineIndex) || input.lineIndex! < 0 || input.lineIndex! >= lines.length) {
        return { error: "Choose an item from this quote to remove.", status: 400 as const };
      }
      lines.splice(input.lineIndex!, 1);
      if (!lines.some((line) => line.kind === "room")) {
        return { error: "A corporate quote must include at least one room category.", status: 409 as const };
      }
    } else {
      const description = input.description?.trim() ?? "";
      const quantity = input.quantity;
      const unitPrice = input.unitPrice;
      if (description.length < 2 || description.length > 160) {
        return { error: "Enter a custom item description between 2 and 160 characters.", status: 400 as const };
      }
      if (!Number.isSafeInteger(quantity) || quantity! < 1 || quantity! > 200 ||
          !Number.isSafeInteger(unitPrice) || unitPrice! < 0 || unitPrice! > 50_000_000) {
        return { error: "Enter a valid custom item quantity and unit price.", status: 400 as const };
      }
      if (lines.length >= 30) return { error: "This quote already has the maximum of 30 item lines.", status: 409 as const };
      const [roomType] = await tx.select({ taxRateBp: roomTypesTable.taxRateBp })
        .from(roomTypesTable)
        .where(eq(roomTypesTable.isActive, true))
        .limit(1);
      const taxRateBp = roomType?.taxRateBp ?? 1750;
      const subtotal = quantity! * unitPrice!;
      const tax = calculateVat(subtotal, taxRateBp, quote.taxInclusive);
      lines.push({
        kind: "custom",
        name: description,
        quantity: quantity!,
        unitPrice: unitPrice!,
        taxRateBp,
        nights: stayNights(quote.checkIn, quote.checkOut),
        subtotal,
        taxAmount: tax.taxAmount,
        total: tax.totalAmount,
      });
    }

    const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0);
    const taxAmount = lines.reduce((sum, line) => sum + line.taxAmount, 0);
    const totalAmount = lines.reduce((sum, line) => sum + line.total, 0);
    const [invoice] = await tx.select().from(invoicesTable)
      .where(eq(invoicesTable.bookingRef, quote.quoteNumber))
      .orderBy(desc(invoicesTable.issuedAt))
      .limit(1);
    const linkedInvoice = invoice && quoteRequestIdFromInvoiceLines(invoice.lineItemsJson) === quote.id ? invoice : null;
    if (linkedInvoice && (linkedInvoice.status === "cancelled" || linkedInvoice.amountPaid > 0)) {
      return { error: "The linked invoice is cancelled or has payments. A manager must review its balance before editing.", status: 409 as const };
    }
    const nights = stayNights(quote.checkIn, quote.checkOut);
    const [updatedQuote] = await tx.update(quoteRequestsTable).set({
      roomLinesJson: JSON.stringify(lines),
      subtotal,
      taxAmount,
      totalAmount,
      roomsCount: lines.filter((line) => line.kind === "room").reduce((sum, line) => sum + line.quantity, 0),
      guestsCount: lines.filter((line) => line.kind === "room").reduce((sum, line) => sum + line.quantity * (line.guestsPerRoom ?? 0), 0),
      updatedAt: new Date(),
    }).where(eq(quoteRequestsTable.id, quote.id)).returning();
    let updatedInvoice = linkedInvoice;
    if (linkedInvoice) {
      const lineItemsJson = invoiceLineItems(quote.id, lines, nights);
      await tx.update(invoicesTable).set({ status: "cancelled" }).where(eq(invoicesTable.id, linkedInvoice.id));
      [updatedInvoice] = await tx.insert(invoicesTable).values(
        revisedInvoiceValues(linkedInvoice, quote, quote.checkOut, nights, subtotal, taxAmount, totalAmount, lineItemsJson),
      ).returning();
    }
    return { quote: updatedQuote, invoice: updatedInvoice, action, totalAmount, itemCount: lines.length };
  });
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
  if (!isManagerRole(user.role)) return NextResponse.json({ error: "Manager access required." }, { status: 403 });
  try {
    const quotes = await db.select().from(quoteRequestsTable).orderBy(desc(quoteRequestsTable.createdAt));
    const quoteNumbers = quotes.map((quote) => quote.quoteNumber);
    const [linkedInvoices, quotePayments] = quoteNumbers.length
      ? await Promise.all([
        db.select({
        bookingRef: invoicesTable.bookingRef,
        id: invoicesTable.id,
        invoiceNumber: invoicesTable.invoiceNumber,
        status: invoicesTable.status,
        issuedAt: invoicesTable.issuedAt,
        totalAmount: invoicesTable.totalAmount,
        amountPaid: invoicesTable.amountPaid,
        balanceDue: invoicesTable.balanceDue,
        sentToEmail: invoicesTable.sentToEmail,
        sentAt: invoicesTable.sentAt,
        lineItemsJson: invoicesTable.lineItemsJson,
        }).from(invoicesTable).where(inArray(invoicesTable.bookingRef, quoteNumbers)).orderBy(desc(invoicesTable.issuedAt)),
        db.select().from(paymentsTable).where(inArray(paymentsTable.reference, quoteNumbers)).orderBy(desc(paymentsTable.createdAt)),
      ])
      : [[], []];
    const paymentsByQuote = new Map<string, typeof quotePayments>();
    for (const payment of quotePayments) {
      if (!payment.reference) continue;
      const current = paymentsByQuote.get(payment.reference) ?? [];
      current.push(payment);
      paymentsByQuote.set(payment.reference, current);
    }
    const invoiceByQuoteId = new Map<string, (typeof linkedInvoices)[number] & { payments: QuotePaymentSummary[] }>();
    for (const invoice of linkedInvoices) {
      const quoteRequestId = quoteRequestIdFromInvoiceLines(invoice.lineItemsJson);
      if (quoteRequestId && !invoiceByQuoteId.has(quoteRequestId)) invoiceByQuoteId.set(quoteRequestId, {
        ...invoice,
        payments: (paymentsByQuote.get(invoice.bookingRef) ?? []).map((payment) => ({
          id: payment.id,
          amount: payment.amount,
          channel: payment.channel,
          txnRef: payment.txnRef,
          status: payment.status,
          verifiedByLabel: payment.verifiedByLabel,
          verifiedAt: payment.verifiedAt,
          createdAt: payment.createdAt,
          note: payment.note,
        })),
      });
    }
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
  if (!isManagerRole(user.role)) return NextResponse.json({ error: "Manager access required." }, { status: 403 });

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
      if (!lines || nights < 1) {
        return { error: "The saved item breakdown is invalid. Review the request before issuing an invoice.", status: 409 as const };
      }
      const roomLines = lines.filter((line) => line.kind === "room");
      if (
        roomLines.reduce((sum, line) => sum + line.quantity, 0) !== quote.roomsCount ||
        roomLines.reduce((sum, line) => sum + line.quantity * (line.guestsPerRoom ?? 0), 0) !== quote.guestsCount ||
        lines.some((line) => line.nights !== nights) ||
        lines.some((line) => line.kind === "meal" && line.quantity !== (line.servingsPerDay ?? 0) * nights) ||
        lines.reduce((sum, line) => sum + line.subtotal, 0) !== quote.subtotal ||
        lines.reduce((sum, line) => sum + line.taxAmount, 0) !== quote.taxAmount ||
        lines.reduce((sum, line) => sum + line.total, 0) !== quote.totalAmount
      ) {
        return { error: "The saved room breakdown does not match this quote. Review the request before issuing an invoice.", status: 409 as const };
      }

      const issuedAt = nowDate();
      const invoiceNumber = `INV-${malawiYear(issuedAt)}-${randomUUID().slice(0, 8).toUpperCase()}`;
      const roomCategories = [...new Set(roomLines.map((line) => line.roomType))];
      const lineItemsJson = invoiceLineItems(quote.id, lines, nights);
      const [invoice] = await tx.insert(invoicesTable).values({
        id: randomUUID(),
        invoiceNumber,
        bookingId: null,
        bookingRef: quote.quoteNumber,
        guestName: (quote.companyName || quote.contactName).slice(0, 160),
        guestEmail: quote.contactEmail,
        guestPhone: quote.contactPhone,
        roomType: `Corporate stay (${roomCategories.length} room ${roomCategories.length === 1 ? "category" : "categories"})`,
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
  if (!isManagerRole(user.role)) return NextResponse.json({ error: "Manager access required." }, { status: 403 });
  try {
    const body = (await request.json()) as {
      id?: string;
      status?: string;
      action?: string;
      extendNights?: number;
      editAction?: string;
      lineIndex?: number;
      description?: string;
      quantity?: number;
      unitPrice?: number;
      amount?: number;
      channel?: string;
      txnRef?: string;
      note?: string;
    };
    const id = (body.id ?? "").trim();
    if (body.action === "email_invoice") {
      if (!id) return NextResponse.json({ error: "Quote request id is required." }, { status: 400 });
      const [quote] = await db.select().from(quoteRequestsTable).where(eq(quoteRequestsTable.id, id)).limit(1);
      if (!quote) return NextResponse.json({ error: "Quote request not found." }, { status: 404 });
      const [invoice] = await db.select().from(invoicesTable)
        .where(eq(invoicesTable.bookingRef, quote.quoteNumber))
        .orderBy(desc(invoicesTable.issuedAt))
        .limit(1);
      if (!invoice || quoteRequestIdFromInvoiceLines(invoice.lineItemsJson) !== quote.id) {
        return NextResponse.json({ error: "No active invoice is linked to this corporate quote." }, { status: 404 });
      }
      if (invoice.status === "cancelled") return NextResponse.json({ error: "This invoice was cancelled. Refresh the corporate record before sending." }, { status: 409 });
      const email = quote.contactEmail?.trim();
      if (!email) return NextResponse.json({ error: "Add a billing email to the corporate request before sending the invoice." }, { status: 400 });

      const lineItems = parseInvoiceLineItems(invoice.lineItemsJson);
      const pdf = await buildInvoicePdf({
        invoiceNumber: invoice.invoiceNumber,
        reference: invoice.bookingRef,
        referenceLabel: "Quote Ref",
        status: invoice.status,
        issueDate: invoice.issuedAt,
        guestName: invoice.guestName,
        phone: invoice.guestPhone ?? "",
        email,
        roomType: invoice.roomType,
        checkIn: invoice.checkIn,
        checkOut: invoice.checkOut,
        nights: invoice.nights,
        adults: 0,
        children: 0,
        guestCount: lineItems.reduce((sum, item) => sum + (item.guestCount ?? 0), 0),
        nightlyRate: invoice.nights > 0 ? Math.round(invoice.subtotal / invoice.nights) : 0,
        staySummary: `${invoice.nights} night${invoice.nights === 1 ? "" : "s"} · ${lineItems.reduce((sum, item) => sum + (item.roomCount ?? 0), 0)} rooms`,
        roomSubtotal: invoice.subtotal,
        extrasTotal: invoice.extrasTotal,
        extras: parseExtras(invoice.lineItemsJson),
        taxAmount: invoice.taxAmount,
        taxRateBp: invoice.taxRateBp,
        taxInclusive: invoice.taxInclusive,
        totalAmount: invoice.totalAmount,
        amountPaid: invoice.amountPaid,
        lineItems,
        paymentHeading: "PAYMENT OPTIONS (PRO-FORMA ONLY)",
        paymentNote: "This pro-forma does not confirm or hold rooms. Availability and final booking terms must be confirmed by Sunrise Motel before payment.",
      });
      const emailContent = corporateInvoiceEmail({
        companyName: invoice.guestName,
        invoiceNumber: invoice.invoiceNumber,
        quoteNumber: quote.quoteNumber,
        checkIn: invoice.checkIn,
        checkOut: invoice.checkOut,
        nights: invoice.nights,
        items: lineItems.map((item) => ({
          description: `${item.description}${item.quantity ? ` · ${item.quantity}` : ""}`,
          amount: item.amount,
        })),
        subtotal: invoice.subtotal,
        taxAmount: invoice.taxAmount,
        totalAmount: invoice.totalAmount,
        amountPaid: invoice.amountPaid,
      });
      const outcome = await sendInvoiceEmail(
        email,
        `Sunrise Motel — invoice ${invoice.invoiceNumber} for ${quote.quoteNumber}`,
        emailContent.html,
        pdf,
        `${invoice.invoiceNumber}.pdf`,
        emailContent.text,
      );
      if (!outcome.sent) {
        await logAudit({
          action: "invoice.email_failed",
          entity: "invoice",
          entityId: invoice.id,
          reference: quote.quoteNumber,
          summary: `${user.name} could not email ${invoice.invoiceNumber} to ${email}: ${outcome.reason}`,
          actor: "manager",
          actorLabel: `${user.staffCode} — ${user.name}`,
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          ip: clientIp(request),
          metadata: { recipient: email, reason: outcome.reason },
        });
        return NextResponse.json({ error: outcome.reason }, { status: 502 });
      }

      const sentAt = new Date();
      const [updatedInvoice] = await db.update(invoicesTable)
        .set({
          sentToEmail: email,
          sentAt,
          status: invoice.amountPaid >= invoice.totalAmount ? "paid" : "sent",
        })
        .where(and(eq(invoicesTable.id, invoice.id), ne(invoicesTable.status, "cancelled")))
        .returning();
      if (!updatedInvoice) {
        return NextResponse.json({ error: `The invoice email was accepted for delivery, but ${invoice.invoiceNumber} changed while sending. Refresh before taking further action.` }, { status: 409 });
      }
      await logAudit({
        action: "invoice.emailed",
        entity: "invoice",
        entityId: invoice.id,
        reference: quote.quoteNumber,
        summary: `${user.name} emailed corporate invoice ${invoice.invoiceNumber} to ${email}.`,
        actor: "manager",
        actorLabel: `${user.staffCode} — ${user.name}`,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        ip: clientIp(request),
        metadata: { recipient: email, invoiceNumber: invoice.invoiceNumber },
      });
      revalidateLiveContent();
      return NextResponse.json({ success: true, invoice: updatedInvoice });
    }
    if (body.action === "record_payment") {
      if (!id) return NextResponse.json({ error: "Quote request id is required." }, { status: 400 });
      if (!Number.isSafeInteger(body.amount) || body.amount! <= 0) {
        return NextResponse.json({ error: "Enter a whole-number payment amount greater than zero." }, { status: 400 });
      }
      if (!PAYMENT_CHANNELS.includes(body.channel as (typeof PAYMENT_CHANNELS)[number])) {
        return NextResponse.json({ error: "Choose a valid payment method." }, { status: 400 });
      }
      const txnRef = body.txnRef?.trim() ?? "";
      const note = body.note?.trim() ?? "";
      if (txnRef.length > 96 || note.length > 500) {
        return NextResponse.json({ error: "The transaction reference or payment note is too long." }, { status: 400 });
      }
      const result = await db.transaction(async (tx) => {
        const [quote] = await tx.select().from(quoteRequestsTable)
          .where(eq(quoteRequestsTable.id, id))
          .limit(1)
          .for("update");
        if (!quote) return { error: "Quote request not found.", status: 404 as const };
        const [invoice] = await tx.select().from(invoicesTable)
          .where(eq(invoicesTable.bookingRef, quote.quoteNumber))
          .orderBy(desc(invoicesTable.issuedAt))
          .limit(1)
          .for("update");
        if (!invoice || quoteRequestIdFromInvoiceLines(invoice.lineItemsJson) !== quote.id) {
          return { error: "No invoice is linked to this corporate quote.", status: 404 as const };
        }
        if (invoice.status === "cancelled") return { error: "A cancelled invoice cannot receive a payment.", status: 409 as const };
        const balanceDue = Math.max(0, invoice.totalAmount - invoice.amountPaid);
        if (balanceDue === 0) return { error: "This invoice is already fully paid.", status: 409 as const };
        if (body.amount! > balanceDue) {
          return { error: `The payment cannot exceed the remaining balance of MWK ${balanceDue.toLocaleString()}.`, status: 400 as const };
        }
        if (txnRef) {
          const [duplicate] = await tx.select({ id: paymentsTable.id }).from(paymentsTable)
            .where(and(eq(paymentsTable.reference, quote.quoteNumber), eq(paymentsTable.txnRef, txnRef)))
            .limit(1);
          if (duplicate) return { error: "That transaction reference has already been recorded for this corporate quote.", status: 409 as const };
        }
        const amountPaid = invoice.amountPaid + body.amount!;
        const nextBalance = Math.max(0, invoice.totalAmount - amountPaid);
        const [updatedInvoice] = await tx.update(invoicesTable)
          .set({ amountPaid, balanceDue: nextBalance, status: nextBalance === 0 ? "paid" : "sent" })
          .where(eq(invoicesTable.id, invoice.id))
          .returning();
        const [payment] = await tx.insert(paymentsTable).values({
          id: randomUUID(),
          bookingId: null,
          reference: quote.quoteNumber,
          amount: body.amount!,
          currency: "MWK",
          channel: body.channel!,
          txnRef: txnRef || null,
          payerName: (quote.companyName || quote.contactName).slice(0, 160),
          payerPhone: quote.contactPhone,
          status: "verified",
          claimedBy: "staff",
          verifiedByLabel: `${user.staffCode} — ${user.name}`,
          verifiedAt: new Date(),
          note: note || "Corporate payment verified by a manager.",
        }).returning();
        return { quote, invoice: updatedInvoice, payment };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      await logAudit({
        action: "payment.verified",
        entity: "payment",
        entityId: result.payment.id,
        reference: result.quote.quoteNumber,
        summary: `${user.name} verified MWK ${result.payment.amount.toLocaleString()} for corporate invoice ${result.invoice.invoiceNumber}${result.payment.txnRef ? ` (ref ${result.payment.txnRef})` : ""}.`,
        actor: "manager",
        actorLabel: `${user.staffCode} — ${user.name}`,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        ip: clientIp(request),
        metadata: {
          invoiceId: result.invoice.id,
          invoiceNumber: result.invoice.invoiceNumber,
          amount: result.payment.amount,
          channel: result.payment.channel,
          balanceDue: result.invoice.balanceDue,
        },
      });
      revalidateLiveContent();
      return NextResponse.json({ success: true, invoice: result.invoice, payment: result.payment });
    }
    if (body.editAction === "add_custom" || body.editAction === "remove") {
      if (!id) return NextResponse.json({ error: "Quote request id is required." }, { status: 400 });
      const result = await reviseQuoteLine(id, body.editAction, body);
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      revalidateLiveContent();
      await logAudit({
        action: result.action === "add_custom" ? "quote.custom_item_added" : "quote.line_removed",
        entity: "quote",
        entityId: result.quote.id,
        reference: result.quote.quoteNumber,
        summary: `${user.name} ${result.action === "add_custom" ? "added a custom item to" : "removed an item from"} ${result.quote.quoteNumber}; revised total MWK ${result.totalAmount.toLocaleString()}.`,
        actor: "manager",
        actorLabel: `${user.staffCode} — ${user.name}`,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        ip: clientIp(request),
        metadata: { editAction: result.action, itemCount: result.itemCount, totalAmount: result.totalAmount, invoiceId: result.invoice?.id },
      });
      return NextResponse.json(result);
    }
    if (Number.isSafeInteger(body.extendNights)) {
      const extraNights = body.extendNights as number;
      if (!id) return NextResponse.json({ error: "Quote request id is required." }, { status: 400 });
      if (extraNights < 1 || extraNights > 30) return NextResponse.json({ error: "Extend by 1 to 30 nights at a time." }, { status: 400 });
      const result = await extendAcceptedQuote(id, extraNights);
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      revalidateLiveContent();
      await logAudit({
        action: "quote.stay_extended",
        entity: "quote",
        entityId: result.quote.id,
        reference: result.quote.quoteNumber,
        summary: `${user.name} extended ${result.quote.quoteNumber} by ${result.addedNights} night(s), updating the estimate${result.invoice ? " and linked invoice" : ""} to MWK ${result.quote.totalAmount.toLocaleString()}.`,
        actor: "manager",
        actorLabel: `${user.staffCode} — ${user.name}`,
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        ip: clientIp(request),
        metadata: { addedNights: result.addedNights, totalNights: result.totalNights, totalAmount: result.quote.totalAmount, invoiceId: result.invoice?.id },
      });
      return NextResponse.json(result);
    }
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
    let accountInvite: { emailSent: boolean; alreadyActive: boolean; error?: string } | null = null;
    if (quote.status === "accepted" && quote.companyName && quote.contactEmail) {
      try {
        const invitation = await inviteGuestProfile({
          fullName: quote.companyName,
          email: quote.contactEmail,
          phone: quote.contactPhone,
          actor: user,
          request,
        });
        accountInvite = {
          emailSent: invitation.emailSent,
          alreadyActive: invitation.alreadyActive,
        };
      } catch (error) {
        accountInvite = {
          emailSent: false,
          alreadyActive: false,
          error: error instanceof Error ? error.message : "The company account invitation could not be sent.",
        };
        console.error("Corporate account invitation failed after quote acceptance:", error);
      }
    }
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
    return NextResponse.json({ quote, accountInvite });
  } catch (error) {
    console.error("Updating quote status failed:", error);
    return NextResponse.json({ error: "Could not update quote status." }, { status: 500 });
  }
}
