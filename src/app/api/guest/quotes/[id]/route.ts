import { NextResponse } from "next/server";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { quoteRequestsTable } from "@/db/schema";
import { readGuestSession } from "@/lib/guest-auth";
import { formatMalawiDate } from "@/lib/time";

export const dynamic = "force-dynamic";

type QuoteLine = {
  kind?: string;
  roomType?: string;
  name?: string;
  mealPeriod?: string;
  quantity?: number;
  guestsPerRoom?: number;
  servingsPerDay?: number;
  nights?: number;
  subtotal?: number;
  total?: number;
};

function parseLines(raw: string): QuoteLine[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((line): line is QuoteLine =>
      Boolean(line) && typeof line === "object" &&
      Number.isSafeInteger((line as QuoteLine).quantity) &&
      Number.isSafeInteger((line as QuoteLine).total) &&
      Number.isSafeInteger((line as QuoteLine).subtotal),
    );
  } catch (error) {
    console.error("Corporate quotation lines are invalid JSON.", error);
    return [];
  }
}

function fitText(value: string, maxWidth: number, font: Awaited<ReturnType<PDFDocument["embedFont"]>>, size: number) {
  let text = value;
  while (text.length > 1 && font.widthOfTextAtSize(text, size) > maxWidth) text = `${text.slice(0, -2)}…`;
  return text;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await readGuestSession(request);
  if (!session?.email) return NextResponse.json({ error: "Sign in to your company account to download quotations." }, { status: 401 });
  try {
    const { id } = await context.params;
    const [quote] = await db.select().from(quoteRequestsTable)
      .where(eq(quoteRequestsTable.id, id))
      .limit(1);
    if (!quote || quote.contactEmail?.trim().toLowerCase() !== session.email.trim().toLowerCase()) {
      return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
    }

    const lines = parseLines(quote.roomLinesJson);
    if (!lines.length) return NextResponse.json({ error: "This quotation has no valid item breakdown." }, { status: 409 });
    const pdf = await PDFDocument.create();
    pdf.setTitle(`${quote.quoteNumber} — Sunrise Motel corporate quotation`);
    pdf.setAuthor("Sunrise Motel, Area 5, Lilongwe");
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.10, 0.13, 0.12);
    const muted = rgb(0.40, 0.43, 0.42);
    const orange = rgb(0.88, 0.43, 0.08);
    const lineColor = rgb(0.88, 0.86, 0.82);
    const money = (amount: number) => `MWK ${Math.round(amount).toLocaleString("en-US")}`;
    let page = pdf.addPage([595.28, 841.89]);
    let y = 780;
    const drawHeader = (continued: boolean) => {
      page.drawRectangle({ x: 0, y: 831, width: 595.28, height: 10, color: orange });
      page.drawText("Sunrise Motel", { x: 44, y: 790, size: 20, font: bold, color: ink });
      page.drawText(continued ? "CORPORATE QUOTATION · CONTINUED" : "CORPORATE QUOTATION", {
        x: 44, y: 762, size: 11, font: bold, color: orange,
      });
      page.drawText("Area 5, Lilongwe · +265 998 688 332", { x: 44, y: 744, size: 9, font, color: muted });
      y = continued ? 720 : 720;
    };
    const drawFooter = (pageNumber: number) => {
      page.drawLine({ start: { x: 44, y: 48 }, end: { x: 551, y: 48 }, thickness: 0.6, color: lineColor });
      page.drawText(`Quotation ${quote.quoteNumber} · Page ${pageNumber}`, { x: 44, y: 32, size: 8, font, color: muted });
      page.drawText("Estimate only — availability must be confirmed; no rooms are held.", { x: 44, y: 19, size: 8, font, color: muted });
    };
    drawHeader(false);
    page.drawText(`Prepared for: ${fitText(quote.companyName ?? "Company", 445, bold, 12)}`, { x: 44, y, size: 12, font: bold, color: ink });
    y -= 20;
    page.drawText(`Contact: ${fitText(quote.contactName, 445, font, 9)}  ·  ${fitText(quote.contactEmail ?? "", 250, font, 9)}`, { x: 44, y, size: 9, font, color: muted });
    y -= 17;
    page.drawText(`Stay: ${quote.checkIn} to ${quote.checkOut}  ·  ${quote.roomsCount} rooms  ·  ${quote.guestsCount} guests`, { x: 44, y, size: 9, font, color: muted });
    y -= 17;
    page.drawText(`Reference: ${quote.quoteNumber}  ·  Valid until ${formatMalawiDate(quote.validUntil)}`, { x: 44, y, size: 9, font, color: muted });
    y -= 30;
    const drawTableHeader = () => {
      page.drawRectangle({ x: 44, y: y - 5, width: 507, height: 22, color: ink });
      page.drawText("DESCRIPTION", { x: 54, y, size: 8, font: bold, color: rgb(1, 1, 1) });
      page.drawText("QTY", { x: 390, y, size: 8, font: bold, color: rgb(1, 1, 1) });
      page.drawText("AMOUNT", { x: 463, y, size: 8, font: bold, color: rgb(1, 1, 1) });
      y -= 28;
    };
    drawTableHeader();
    for (const item of lines) {
      if (y < 95) {
        drawFooter(pdf.getPageCount());
        page = pdf.addPage([595.28, 841.89]);
        drawHeader(true);
        drawTableHeader();
      }
      const description = item.kind === "meal"
        ? `${item.mealPeriod ?? "Meal"} · ${item.name ?? "Meal"} · ${item.nights ?? 1} day(s)`
        : `${item.roomType ?? "Accommodation"} · ${item.guestsPerRoom ?? 1} guest(s) per room · ${item.nights ?? 1} night(s)`;
      page.drawText(fitText(description, 320, font, 9), { x: 54, y, size: 9, font, color: ink });
      page.drawText(String(item.quantity ?? 1), { x: 390, y, size: 9, font, color: ink });
      page.drawText(money(item.total ?? 0), { x: 463, y, size: 9, font, color: ink });
      y -= 20;
      page.drawLine({ start: { x: 54, y: y + 6 }, end: { x: 541, y: y + 6 }, thickness: 0.4, color: lineColor });
    }
    if (y < 145) {
      drawFooter(pdf.getPageCount());
      page = pdf.addPage([595.28, 841.89]);
      drawHeader(true);
    }
    y -= 10;
    page.drawText("Subtotal", { x: 350, y, size: 9, font, color: muted });
    page.drawText(money(quote.subtotal), { x: 445, y, size: 9, font, color: ink });
    y -= 17;
    page.drawText(`VAT ${quote.taxInclusive ? "(included)" : ""}`, { x: 350, y, size: 9, font, color: muted });
    page.drawText(money(quote.taxAmount), { x: 445, y, size: 9, font, color: ink });
    y -= 20;
    page.drawLine({ start: { x: 340, y: y + 12 }, end: { x: 551, y: y + 12 }, thickness: 1.2, color: orange });
    page.drawText("ESTIMATED TOTAL", { x: 350, y, size: 10, font: bold, color: ink });
    page.drawText(money(quote.totalAmount), { x: 445, y, size: 10, font: bold, color: orange });
    if (quote.notes) {
      y -= 26;
      page.drawText(`Notes: ${fitText(quote.notes.replace(/\s+/g, " "), 470, font, 8)}`, { x: 44, y, size: 8, font, color: muted });
    }
    drawFooter(pdf.getPageCount());
    const bytes = await pdf.save();
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${quote.quoteNumber}-quotation.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Corporate quotation PDF generation failed:", error);
    return NextResponse.json({ error: "Could not generate the quotation PDF." }, { status: 500 });
  }
}
