import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { mraTaxPeriodsTable, mraTaxRemittancesTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { isMotelManagerRole, readSession } from "@/lib/staff-auth";
import { revalidateLiveContent } from "@/lib/revalidate";
import { malawiDatePart } from "@/lib/time";

export const dynamic = "force-dynamic";

const METHODS = ["bank", "cash", "m_pesa", "airtel_money", "card", "other"];

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00+02:00`);
  return !Number.isNaN(parsed.getTime()) && malawiDatePart(parsed) === value;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ periodId: string }> },
) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });
  const { periodId } = await params;
  let body: { amount?: number | string; paidOn?: string; paymentReference?: string; method?: string; note?: string };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: "Enter the payment date, amount, and reference." }, { status: 400 });
  }

  const amount = Number(body.amount);
  const paidOn = (body.paidOn ?? "").trim();
  const paymentReference = (body.paymentReference ?? "").trim();
  const method = body.method ?? "bank";
  const note = (body.note ?? "").trim();
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return NextResponse.json({ error: "Enter a whole-number payment amount greater than zero." }, { status: 400 });
  }
  if (!validDate(paidOn) || paidOn > malawiDatePart()) {
    return NextResponse.json({ error: "Choose a valid payment date that is not in the future." }, { status: 400 });
  }
  if (!paymentReference || paymentReference.length > 96) {
    return NextResponse.json({ error: "Enter a payment reference of 1 to 96 characters." }, { status: 400 });
  }
  if (!METHODS.includes(method)) return NextResponse.json({ error: "Choose a supported payment method." }, { status: 400 });
  if (note.length > 500) return NextResponse.json({ error: "The payment note must be 500 characters or fewer." }, { status: 400 });

  try {
    const result = await db.transaction(async (tx) => {
      const [period] = await tx.select().from(mraTaxPeriodsTable)
        .where(eq(mraTaxPeriodsTable.id, periodId))
        .for("update")
        .limit(1);
      if (!period) return { error: "Tax period not found.", status: 404 as const };
      const remittances = await tx.select().from(mraTaxRemittancesTable)
        .where(eq(mraTaxRemittancesTable.periodId, periodId));
      const paidTotal = remittances.reduce((sum, remittance) => sum + remittance.amount, 0);
      const remaining = Math.max(0, period.netVatDue - paidTotal);
      if (amount > remaining) {
        return { error: `This payment is more than the remaining recorded VAT due (${remaining.toLocaleString()} MWK).`, status: 400 as const };
      }
      const [remittance] = await tx.insert(mraTaxRemittancesTable).values({
        id: randomUUID(),
        periodId,
        amount,
        paidOn,
        paymentReference,
        method,
        recordedBy: `${user.staffCode} — ${user.name}`,
        note: note || null,
      }).returning();
      return { remittance, period, paidTotal: paidTotal + amount };
    });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    revalidateLiveContent();
    await logAudit({
      action: "MRA_TAX_REMITTANCE_RECORDED",
      entity: "mra_tax_period",
      entityId: result.period.id,
      summary: `${user.name} recorded an MRA remittance of MWK ${amount.toLocaleString()} for ${result.period.periodFrom} to ${result.period.periodTo}.`,
      actor: "manager",
      actorLabel: `${user.staffCode} — ${user.name}`,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      ip: clientIp(request),
      metadata: { periodId, amount, paidOn, paymentReference, method, paidTotal: result.paidTotal },
    });
    return NextResponse.json({ remittance: result.remittance, paidTotal: result.paidTotal }, { status: 201 });
  } catch (error) {
    console.error("Recording an MRA remittance failed", error);
    return NextResponse.json({ error: "Could not record the MRA payment. Please try again." }, { status: 500 });
  }
}
