import { NextResponse } from "next/server";
import { db } from "@/db";
import { bookings, invoicesTable } from "@/db/schema";
import { buildInvoicePdf, parseExtras, parseInvoiceLineItems, quoteRequestIdFromInvoiceLines } from "@/lib/invoice-pdf";
import { desc, eq, or } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ reference: string }> }) {
  try {
    const { reference } = await context.params;
    const rawReference = decodeURIComponent(reference).trim();
    const ref = rawReference.toUpperCase();
    const [booking] = await db.select().from(bookings).where(eq(bookings.reference, ref)).limit(1);
    if (!booking) {
      let [standaloneInvoice] = await db.select().from(invoicesTable)
        .where(or(eq(invoicesTable.invoiceNumber, ref), eq(invoicesTable.id, rawReference)))
        .limit(1);
      if (!standaloneInvoice) {
        [standaloneInvoice] = await db.select().from(invoicesTable)
          .where(eq(invoicesTable.bookingRef, ref))
          .orderBy(desc(invoicesTable.issuedAt))
          .limit(1);
      }
      if (!standaloneInvoice) return NextResponse.json({ error: `No invoice found for reference ${ref}.` }, { status: 404 });
      const quoteRequestId = quoteRequestIdFromInvoiceLines(standaloneInvoice.lineItemsJson);
      const quoteLineItems = quoteRequestId
        ? parseInvoiceLineItems(standaloneInvoice.lineItemsJson)
        : undefined;
      const pdf = await buildInvoicePdf({
        invoiceNumber: standaloneInvoice.invoiceNumber,
        reference: standaloneInvoice.bookingRef,
        referenceLabel: quoteRequestId ? "Quote Ref" : undefined,
        status: standaloneInvoice.status,
        issueDate: standaloneInvoice.issuedAt,
        guestName: standaloneInvoice.guestName,
        phone: standaloneInvoice.guestPhone ?? "",
        email: standaloneInvoice.guestEmail,
        roomType: standaloneInvoice.roomType,
        checkIn: standaloneInvoice.checkIn,
        checkOut: standaloneInvoice.checkOut,
        nights: standaloneInvoice.nights,
        adults: 0,
        children: 0,
        guestCount: quoteLineItems?.reduce((sum, item) => sum + (item.guestCount ?? 0), 0),
        nightlyRate: standaloneInvoice.nights > 0 ? Math.round(standaloneInvoice.subtotal / standaloneInvoice.nights) : 0,
        staySummary: quoteLineItems
          ? `${standaloneInvoice.nights} night${standaloneInvoice.nights === 1 ? "" : "s"} · ${quoteLineItems.reduce((sum, item) => sum + (item.roomCount ?? 0), 0)} rooms`
          : undefined,
        roomSubtotal: standaloneInvoice.subtotal,
        extrasTotal: standaloneInvoice.extrasTotal,
        extras: parseExtras(standaloneInvoice.lineItemsJson),
        taxAmount: standaloneInvoice.taxAmount,
        taxRateBp: standaloneInvoice.taxRateBp,
        taxInclusive: standaloneInvoice.taxInclusive,
        totalAmount: standaloneInvoice.totalAmount,
        amountPaid: standaloneInvoice.amountPaid,
        lineItems: quoteLineItems,
        paymentHeading: quoteRequestId ? "PAYMENT OPTIONS (PRO-FORMA ONLY)" : undefined,
        paymentNote: quoteRequestId
          ? "This pro-forma does not confirm or hold rooms. Availability and final booking terms must be confirmed by Sunrise Motel before payment."
          : undefined,
      });
      return new Response(Buffer.from(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${standaloneInvoice.invoiceNumber}-sunrise-motel.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const [invoice] = await db.select().from(invoicesTable).where(eq(invoicesTable.bookingId, booking.id)).limit(1);

    const pdf = await buildInvoicePdf({
      invoiceNumber: booking.invoiceNumber || `INV-${booking.reference}`,
      reference: booking.reference,
      status: booking.status,
      issueDate: invoice?.issuedAt ?? booking.createdAt,
      guestName: booking.guestName,
      phone: booking.phone,
      email: booking.email,
      roomType: booking.roomType,
      assignedRoom: booking.assignedRoom,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      nights: booking.nights,
      adults: booking.adults,
      children: booking.children,
      nightlyRate: booking.nightlyRate,
      roomSubtotal: invoice?.subtotal,
      discountAmount: booking.discount,
      extras: parseExtras(booking.extras),
      extrasTotal: invoice?.extrasTotal ?? parseExtras(booking.extras).reduce((sum, extra) => sum + (extra.amount ?? 0), 0),
      taxAmount: invoice?.taxAmount,
      taxRateBp: invoice?.taxRateBp,
      taxInclusive: invoice?.taxInclusive,
      totalAmount: booking.totalAmount,
      amountPaid: booking.amountPaid,
      requests: booking.requests,
    });

    const filename = `${booking.invoiceNumber || booking.reference}-sunrise-motel.pdf`;
    return new Response(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Invoice PDF generation failed:", error);
    return NextResponse.json({ error: "Could not generate the invoice PDF." }, { status: 500 });
  }
}
