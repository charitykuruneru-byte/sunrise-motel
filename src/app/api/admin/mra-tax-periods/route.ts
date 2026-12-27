import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { mraTaxPeriodsTable, mraTaxRemittancesTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { buildMraTaxSnapshot } from "@/lib/mra-tax-report";
import { isMotelManagerRole, readSession } from "@/lib/staff-auth";
import { revalidateLiveContent } from "@/lib/revalidate";
import { malawiDatePart } from "@/lib/time";

export const dynamic = "force-dynamic";

function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00+02:00`);
  return !Number.isNaN(parsed.getTime()) && malawiDatePart(parsed) === value;
}

export async function GET(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if (!validDate(from) || !validDate(to) || from > to) {
    return NextResponse.json({ error: "Choose a valid start and end date for the tax period." }, { status: 400 });
  }

  const [period] = await db.select().from(mraTaxPeriodsTable)
    .where(and(eq(mraTaxPeriodsTable.periodFrom, from), eq(mraTaxPeriodsTable.periodTo, to)))
    .limit(1);
  if (!period) return NextResponse.json({ period: null, remittances: [] }, { headers: { "Cache-Control": "no-store" } });
  const remittances = await db.select().from(mraTaxRemittancesTable)
    .where(eq(mraTaxRemittancesTable.periodId, period.id))
    .orderBy(desc(mraTaxRemittancesTable.paidOn), desc(mraTaxRemittancesTable.createdAt));
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(period.snapshotJson);
  } catch (error) {
    console.error("Saved MRA tax snapshot is invalid JSON", { periodId: period.id, error });
    return NextResponse.json({ error: "The saved tax-period report is unreadable. Contact an administrator before recording a payment." }, { status: 500 });
  }
  return NextResponse.json({ period, snapshot, remittances }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });

  let body: { from?: string; to?: string };
  try {
    body = await request.json() as { from?: string; to?: string };
  } catch {
    return NextResponse.json({ error: "Send the tax-period start and end dates." }, { status: 400 });
  }
  const from = body.from ?? null;
  const to = body.to ?? null;
  if (!validDate(from) || !validDate(to) || from > to) {
    return NextResponse.json({ error: "Choose a valid start and end date for the tax period." }, { status: 400 });
  }

  try {
    const snapshot = await buildMraTaxSnapshot(from, to);
    const result = await db.transaction(async (tx) => {
      const id = randomUUID();
      await tx.insert(mraTaxPeriodsTable).values({
        id,
        periodFrom: from,
        periodTo: to,
        grossSales: snapshot.grossSales,
        recordedSalesBase: snapshot.recordedSalesBase,
        outputVat: snapshot.outputVat,
        inputVatCredit: snapshot.inputVatCredit,
        netVatDue: snapshot.netVatDue,
        unclassifiedSales: snapshot.unclassifiedSales,
        guestCount: snapshot.guestCount,
        roomNights: snapshot.roomNights,
        activityCount: snapshot.activityCount,
        snapshotJson: JSON.stringify(snapshot),
        preparedBy: `${user.staffCode} — ${user.name}`,
      }).onConflictDoNothing();
      const [period] = await tx.select().from(mraTaxPeriodsTable)
        .where(and(eq(mraTaxPeriodsTable.periodFrom, from), eq(mraTaxPeriodsTable.periodTo, to)))
        .for("update")
        .limit(1);
      if (!period) throw new Error("The tax period could not be saved.");
      const [existingRemittance] = await tx.select({ id: mraTaxRemittancesTable.id })
        .from(mraTaxRemittancesTable)
        .where(eq(mraTaxRemittancesTable.periodId, period.id))
        .limit(1);
      if (existingRemittance) return { conflict: true as const, period };
      const [savedPeriod] = await tx.update(mraTaxPeriodsTable).set({
        grossSales: snapshot.grossSales,
        recordedSalesBase: snapshot.recordedSalesBase,
        outputVat: snapshot.outputVat,
        inputVatCredit: snapshot.inputVatCredit,
        netVatDue: snapshot.netVatDue,
        unclassifiedSales: snapshot.unclassifiedSales,
        guestCount: snapshot.guestCount,
        roomNights: snapshot.roomNights,
        activityCount: snapshot.activityCount,
        snapshotJson: JSON.stringify(snapshot),
        preparedBy: `${user.staffCode} — ${user.name}`,
        preparedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(mraTaxPeriodsTable.id, period.id)).returning();
      return { conflict: false as const, period: savedPeriod, snapshot };
    });
    if (result.conflict) {
      return NextResponse.json({ error: "This tax period already has a remittance. Its saved report is locked to preserve the payment record.", period: result.period }, { status: 409 });
    }
    revalidateLiveContent();
    await logAudit({
      action: "MRA_TAX_PERIOD_PREPARED",
      entity: "mra_tax_period",
      entityId: result.period.id,
      summary: `${user.name} prepared the MRA/VAT working paper for ${from} to ${to}.`,
      actor: "manager",
      actorLabel: `${user.staffCode} — ${user.name}`,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      ip: clientIp(request),
      metadata: { periodFrom: from, periodTo: to, grossSales: snapshot.grossSales, outputVat: snapshot.outputVat, inputVatCredit: snapshot.inputVatCredit, netVatDue: snapshot.netVatDue },
    });
    return NextResponse.json({ period: result.period, snapshot: result.snapshot, remittances: [] }, { status: 201 });
  } catch (error) {
    console.error("Preparing an MRA tax period failed", error);
    return NextResponse.json({ error: "Could not save this MRA/VAT period. Please try again." }, { status: 500 });
  }
}
