import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  hospitalityExpensesTable,
  hospitalityFamilyMembersTable,
  hospitalityPaymentsTable,
  hospitalitySaleItemsTable,
  hospitalitySalesTable,
  hospitalityShiftDeclarationsTable,
  hospitalityShiftsTable,
  hospitalityShiftSummariesTable,
} from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { isManagerRole, readSession } from "@/lib/staff-auth";
import { closeoutVariance, expectedCashAtClose, hospitalityBarSalesTotal, outstandingBalance } from "@/lib/hospitality-ledger";
import { malawiDatePart } from "@/lib/time";

export const dynamic = "force-dynamic";

const METHODS = [
  "cash",
  "airtel_money",
  "tnm_mpamba",
  "national_bank_pos",
  "fcb_transfer",
  "bank_transfer",
  "card",
  "other",
] as const;
const CASH_METHOD = "cash";
const DECLARATION_METHODS = [
  "food_cash",
  "bar_cash",
  "airtel_money",
  "tnm_mpamba",
  "national_bank_pos",
  "fcb_transfer",
  "bank_transfer",
  "card",
  "other",
] as const;

function isBusinessDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00+02:00`);
  return !Number.isNaN(parsed.getTime()) && malawiDatePart(parsed) === value;
}

function isBusinessMonth(value: string) {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  const [year, month] = value.split("-").map(Number);
  return year >= 2000 && month >= 1 && month <= 12;
}

function text(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function amount(value: unknown, allowZero = false) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && value.trim() === "")) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < (allowZero ? 0 : 1)) return null;
  return parsed;
}

function isPaymentMethod(value: unknown): value is (typeof METHODS)[number] {
  return typeof value === "string" && METHODS.includes(value as (typeof METHODS)[number]);
}

function actorLabel(user: { staffCode: string; name: string }) {
  return `${user.staffCode} — ${user.name}`;
}

function hasSalesAccess(role: string) {
  return isManagerRole(role) || role === "staff" || role === "auditor";
}

function canWriteSales(role: string) {
  return isManagerRole(role) || role === "staff";
}

function audit(request: Request, user: NonNullable<Awaited<ReturnType<typeof readSession>>>, action: string, entity: string, entityId: string, summary: string, metadata?: Record<string, unknown>) {
  return logAudit({
    action,
    entity,
    entityId,
    summary,
    actor: "manager",
    actorLabel: actorLabel(user),
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    ip: clientIp(request),
    metadata,
  });
}

export async function GET(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!hasSalesAccess(user.role)) return NextResponse.json({ error: "Sales workspace access required." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const requestedMonth = searchParams.get("month");
  const familyReportMonth = searchParams.get("familyMonth");
  const requestedDate = searchParams.get("date") ?? malawiDatePart();
  if ((requestedMonth && !isBusinessMonth(requestedMonth)) || (!requestedMonth && !isBusinessDate(requestedDate))) {
    if (requestedMonth) return NextResponse.json({ error: "Choose a valid archive month (YYYY-MM)." }, { status: 400 });
    return NextResponse.json({ error: "Choose a valid business date (YYYY-MM-DD)." }, { status: 400 });
  }
  if (familyReportMonth && !isBusinessMonth(familyReportMonth)) {
    return NextResponse.json({ error: "Choose a valid family report month (YYYY-MM)." }, { status: 400 });
  }

  try {
    const monthStart = requestedMonth ? `${requestedMonth}-01` : "";
    const monthEnd = requestedMonth
      ? `${requestedMonth}-${String(new Date(Date.UTC(Number(requestedMonth.slice(0, 4)), Number(requestedMonth.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`
      : "";
    const shifts = await db.select().from(hospitalityShiftsTable)
      .where(requestedMonth
        ? and(gte(hospitalityShiftsTable.businessDate, monthStart), lte(hospitalityShiftsTable.businessDate, monthEnd))
        : eq(hospitalityShiftsTable.businessDate, requestedDate))
      .orderBy(asc(hospitalityShiftsTable.businessDate), asc(hospitalityShiftsTable.shiftCode));
    const shiftIds = shifts.map((shift) => shift.id);
    const familyReportStart = familyReportMonth ? `${familyReportMonth}-01` : "";
    const familyReportEnd = familyReportMonth
      ? `${familyReportMonth}-${String(new Date(Date.UTC(Number(familyReportMonth.slice(0, 4)), Number(familyReportMonth.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`
      : "";
    const [creditSales, currentSales, familyMonthRows] = await Promise.all([
      db.select().from(hospitalitySalesTable)
        .where(eq(hospitalitySalesTable.kind, "credit"))
        .orderBy(desc(hospitalitySalesTable.createdAt))
        .limit(500),
      shiftIds.length
        ? db.select().from(hospitalitySalesTable).where(inArray(hospitalitySalesTable.shiftId, shiftIds))
        : Promise.resolve([]),
      familyReportMonth
        ? db.select({
          sale: hospitalitySalesTable,
          businessDate: hospitalityShiftsTable.businessDate,
          shiftCode: hospitalityShiftsTable.shiftCode,
        })
          .from(hospitalitySalesTable)
          .innerJoin(hospitalityShiftsTable, eq(hospitalitySalesTable.shiftId, hospitalityShiftsTable.id))
          .where(and(
            eq(hospitalitySalesTable.kind, "family"),
            gte(hospitalityShiftsTable.businessDate, familyReportStart),
            lte(hospitalityShiftsTable.businessDate, familyReportEnd),
          ))
          .orderBy(asc(hospitalityShiftsTable.businessDate), asc(hospitalityShiftsTable.shiftCode), asc(hospitalitySalesTable.createdAt))
        : Promise.resolve([]),
    ]);
    const monthlyFamilySales = familyMonthRows.map((row) => row.sale);
    const saleRows = [...new Map([...currentSales, ...creditSales, ...monthlyFamilySales].map((sale) => [sale.id, sale])).values()];
    const saleIds = saleRows.map((sale) => sale.id);
    const [items, payments, expenses, declarations, summaries, familyMembers] = await Promise.all([
      saleIds.length
        ? db.select().from(hospitalitySaleItemsTable).where(inArray(hospitalitySaleItemsTable.saleId, saleIds)).orderBy(asc(hospitalitySaleItemsTable.createdAt))
        : Promise.resolve([]),
      saleIds.length && shiftIds.length
        ? db.select().from(hospitalityPaymentsTable)
          .where(or(inArray(hospitalityPaymentsTable.saleId, saleIds), inArray(hospitalityPaymentsTable.shiftId, shiftIds)))
          .orderBy(desc(hospitalityPaymentsTable.receivedAt))
        : saleIds.length
          ? db.select().from(hospitalityPaymentsTable).where(inArray(hospitalityPaymentsTable.saleId, saleIds)).orderBy(desc(hospitalityPaymentsTable.receivedAt))
          : shiftIds.length
            ? db.select().from(hospitalityPaymentsTable).where(inArray(hospitalityPaymentsTable.shiftId, shiftIds)).orderBy(desc(hospitalityPaymentsTable.receivedAt))
        : Promise.resolve([]),
      shiftIds.length
        ? db.select().from(hospitalityExpensesTable).where(inArray(hospitalityExpensesTable.shiftId, shiftIds)).orderBy(desc(hospitalityExpensesTable.createdAt))
        : Promise.resolve([]),
      shiftIds.length
        ? db.select().from(hospitalityShiftDeclarationsTable).where(inArray(hospitalityShiftDeclarationsTable.shiftId, shiftIds))
        : Promise.resolve([]),
      shiftIds.length
        ? db.select().from(hospitalityShiftSummariesTable).where(inArray(hospitalityShiftSummariesTable.shiftId, shiftIds))
        : Promise.resolve([]),
      db.select().from(hospitalityFamilyMembersTable)
        .orderBy(asc(hospitalityFamilyMembersTable.name)),
    ]);

    const itemsBySale = new Map<string, typeof items>();
    for (const item of items) itemsBySale.set(item.saleId, [...(itemsBySale.get(item.saleId) ?? []), item]);
    const paymentsBySale = new Map<string, typeof payments>();
    for (const payment of payments) paymentsBySale.set(payment.saleId, [...(paymentsBySale.get(payment.saleId) ?? []), payment]);
    const totalBySale = new Map<string, number>();
    const paidBySale = new Map<string, number>();
    const balanceByDepartment = new Map<string, { foodTotal: number; barTotal: number; foodPaid: number; barPaid: number }>();
    for (const sale of saleRows) {
      const saleItems = itemsBySale.get(sale.id) ?? [];
      const salePayments = paymentsBySale.get(sale.id) ?? [];
      totalBySale.set(sale.id, saleItems.reduce((sum, item) => sum + item.amount, 0));
      paidBySale.set(sale.id, salePayments.reduce((sum, payment) => sum + payment.amount, 0));
      balanceByDepartment.set(sale.id, {
        foodTotal: saleItems.filter((item) => item.department === "food").reduce((sum, item) => sum + item.amount, 0),
        barTotal: saleItems.filter((item) => item.department === "bar").reduce((sum, item) => sum + item.amount, 0),
        foodPaid: salePayments.filter((payment) => payment.department === "food").reduce((sum, payment) => sum + payment.amount, 0),
        barPaid: salePayments.filter((payment) => payment.department === "bar").reduce((sum, payment) => sum + payment.amount, 0),
      });
    }

    const saleSummary = (sale: (typeof saleRows)[number]) => {
      const total = totalBySale.get(sale.id) ?? 0;
      const paid = paidBySale.get(sale.id) ?? 0;
      const departmentBalance = balanceByDepartment.get(sale.id);
      return {
        ...sale,
        items: itemsBySale.get(sale.id) ?? [],
        payments: paymentsBySale.get(sale.id) ?? [],
        total,
        amountPaid: paid,
        balanceDue: sale.kind === "credit" ? outstandingBalance(total, paid) : 0,
        balanceByDepartment: {
          food: outstandingBalance(departmentBalance?.foodTotal ?? 0, departmentBalance?.foodPaid ?? 0),
          bar: outstandingBalance(departmentBalance?.barTotal ?? 0, departmentBalance?.barPaid ?? 0),
        },
      };
    };

    const responseShifts = shifts.map((shift) => {
      const shiftSales = currentSales.filter((sale) => sale.shiftId === shift.id);
      const shiftPayments = payments.filter((payment) => payment.shiftId === shift.id);
      const shiftExpenses = expenses.filter((expense) => expense.shiftId === shift.id);
      const shiftDeclarations = declarations.filter((declaration) => declaration.shiftId === shift.id);
      const summary = summaries.find((entry) => entry.shiftId === shift.id) ?? null;
      const saleRowsById = new Map(saleRows.map((sale) => [sale.id, sale]));
      const oldBalancePayments = shiftPayments.filter((payment) => {
        const sale = saleRowsById.get(payment.saleId);
        return sale?.kind === "credit" && sale.shiftId !== shift.id;
      });
      const oldBalancePaymentIds = new Set(oldBalancePayments.map((payment) => payment.id));
      const currentCreditSales = shiftSales.map(saleSummary).filter((sale) => sale.kind === "credit");
      const totalByMethod = new Map<string, number>();
      const addTender = (method: string, value: number) => totalByMethod.set(method, (totalByMethod.get(method) ?? 0) + value);
      if (summary) {
        addTender(CASH_METHOD, summary.foodCash + summary.barCash);
        for (const entry of summary.cashlessEntries) addTender(entry.method, entry.amount);
        for (const payment of oldBalancePayments) addTender(payment.method, payment.amount);
      } else {
        for (const payment of shiftPayments) addTender(payment.method, payment.amount);
      }
      const foodSales = summary?.foodSales ?? shiftSales.reduce((sum, sale) => sum + (itemsBySale.get(sale.id) ?? [])
        .filter((item) => item.department === "food").reduce((itemsSum, item) => itemsSum + item.amount, 0), 0);
      const legacyBarSales = summary?.barSales ?? shiftSales.reduce((sum, sale) => sum + (itemsBySale.get(sale.id) ?? [])
        .filter((item) => item.department === "bar").reduce((itemsSum, item) => itemsSum + item.amount, 0), 0);
      const currentGross = summary ? summary.foodSales + legacyBarSales : shiftSales.reduce((sum, sale) => sum + (totalBySale.get(sale.id) ?? 0), 0);
      const familyCharges = shiftSales.filter((sale) => sale.kind === "family")
        .reduce((sum, sale) => sum + (totalBySale.get(sale.id) ?? 0), 0);
      const creditSalesTotal = shiftSales.filter((sale) => sale.kind === "credit")
        .reduce((sum, sale) => sum + (totalBySale.get(sale.id) ?? 0), 0);
      const approvedExpenses = shiftExpenses.filter((expense) => expense.status === "approved" || expense.status === "emergency");
      const totalExpenses = approvedExpenses.reduce((sum, expense) => sum + expense.amount, 0);
      const barExpenses = approvedExpenses.filter((expense) => expense.department === "bar")
        .reduce((sum, expense) => sum + expense.amount, 0);
      const unpaidBarTotal = currentCreditSales.reduce((sum, sale) => sum + sale.balanceByDepartment.bar, 0);
      const summaryCashlessByDepartment = summary?.cashlessEntries.reduce((totals, entry) => {
        totals[entry.department] += entry.amount;
        return totals;
      }, { food: 0, bar: 0, accommodation: 0 }) ?? { food: 0, bar: 0, accommodation: 0 };
      const barSales = summary
        ? hospitalityBarSalesTotal(
          summary.barCash,
          summary.cashlessEntries
            .filter((entry) => entry.department === "bar" && entry.method !== CASH_METHOD)
            .reduce((sum, entry) => sum + entry.amount, 0),
          barExpenses,
          unpaidBarTotal,
        )
        : shiftSales.reduce((sum, sale) => sum + (itemsBySale.get(sale.id) ?? [])
          .filter((item) => item.department === "bar").reduce((itemsSum, item) => itemsSum + item.amount, 0), 0);
      const cashExpenses = approvedExpenses.filter((expense) => expense.method === CASH_METHOD)
        .reduce((sum, expense) => sum + expense.amount, 0);
      const cashReceived = totalByMethod.get(CASH_METHOD) ?? 0;
      const expectedCash = expectedCashAtClose(shift.openingCash, cashReceived, cashExpenses);
      const declarationsByMethod = Object.fromEntries(shiftDeclarations.map((entry) => [entry.method, entry.declaredAmount]));
      const foodCash = summary
        ? summary.foodCash
        : shiftPayments.filter((payment) => !oldBalancePaymentIds.has(payment.id) && payment.method === CASH_METHOD && payment.department === "food").reduce((sum, payment) => sum + payment.amount, 0);
      const barCash = summary
        ? summary.barCash
        : shiftPayments.filter((payment) => !oldBalancePaymentIds.has(payment.id) && payment.method === CASH_METHOD && payment.department === "bar").reduce((sum, payment) => sum + payment.amount, 0);
      const foodCashExpenses = approvedExpenses.filter((expense) => expense.method === CASH_METHOD && expense.department === "food")
        .reduce((sum, expense) => sum + expense.amount, 0);
      const barCashExpenses = approvedExpenses.filter((expense) => expense.method === CASH_METHOD && expense.department === "bar")
        .reduce((sum, expense) => sum + expense.amount, 0);
      const nonCashExpected = {
        ...Object.fromEntries([...totalByMethod.entries()].filter(([method]) => method !== CASH_METHOD)),
        food_cash: foodCash - foodCashExpenses,
        bar_cash: barCash - barCashExpenses,
      };
      const cashlessDeclared = shiftDeclarations.filter((entry) => entry.method !== "food_cash" && entry.method !== "bar_cash")
        .reduce((sum, entry) => sum + entry.declaredAmount, 0);
      const cashlessExpected = [...totalByMethod.entries()].filter(([method]) => method !== CASH_METHOD)
        .reduce((sum, [, total]) => sum + total, 0);
      const oldBalanceCollected = oldBalancePayments.reduce((sum, payment) => sum + payment.amount, 0);
      const foodCashless = summary
        ? summaryCashlessByDepartment.food
        : shiftPayments.filter((payment) => !oldBalancePaymentIds.has(payment.id) && payment.method !== CASH_METHOD && payment.department === "food").reduce((sum, payment) => sum + payment.amount, 0);
      const barCashless = summary
        ? summaryCashlessByDepartment.bar
        : shiftPayments.filter((payment) => !oldBalancePaymentIds.has(payment.id) && payment.method !== CASH_METHOD && payment.department === "bar").reduce((sum, payment) => sum + payment.amount, 0);
      const accommodationReceived = summaryCashlessByDepartment.accommodation;
      const currentCashlessSales = summary
        ? summary.cashlessEntries.filter((entry) => entry.method !== CASH_METHOD).reduce((sum, entry) => sum + entry.amount, 0)
        : shiftPayments.filter((payment) => !oldBalancePaymentIds.has(payment.id) && payment.method !== CASH_METHOD).reduce((sum, payment) => sum + payment.amount, 0);

      return {
        ...shift,
        sales: shiftSales.map(saleSummary).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
        payments: shiftPayments,
        expenses: shiftExpenses,
        declarations: shiftDeclarations,
        summary,
        totals: {
          foodSales,
          barSales,
          grossSales: summary ? summary.foodSales + barSales : currentGross,
          creditSales: creditSalesTotal,
          familyCharges,
          receipts: cashReceived + cashlessExpected,
          oldBalanceCollected,
          cashReceived,
          foodCash,
          barCash,
          foodCashless,
          barCashless,
          currentCashlessSales,
          accommodationReceived,
          cashSalesReceiptTotal: summary?.cashSalesReceiptTotal ?? null,
          cashSalesReceiptVariance: summary ? summary.cashSalesReceiptTotal - (summary.foodCash + summary.barCash) : null,
          cashlessExpected,
          cashlessDeclared,
          totalExpenses,
          pendingExpenses: shiftExpenses.filter((expense) => expense.status === "pending").reduce((sum, expense) => sum + expense.amount, 0),
          expectedCash,
          cashVariance: closeoutVariance(shift.countedCash, expectedCash),
          tenderTotals: Object.fromEntries(totalByMethod),
          declaredByMethod: declarationsByMethod,
          expectedByMethod: nonCashExpected,
          cashlessEntries: summary?.cashlessEntries ?? [],
        },
      };
    });

    const unpaidSales = creditSales.map(saleSummary).filter((sale) => sale.balanceDue > 0);
    const familyReport = familyMonthRows.map((row) => ({
      ...saleSummary(row.sale),
      businessDate: row.businessDate,
      shiftCode: row.shiftCode,
    }));
    return NextResponse.json({ date: requestedDate, month: requestedMonth, shifts: responseShifts, familyMembers, unpaidSales, familyReport, familyReportMonth, methods: METHODS });
  } catch (error) {
    console.error("Loading hospitality sales failed", error);
    return NextResponse.json({ error: "Could not load sales and shift records." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!canWriteSales(user.role)) return NextResponse.json({ error: "Staff or manager access required." }, { status: 403 });

  try {
    const body = await request.json() as Record<string, unknown>;
    const action = text(body.action, 32);
    const label = actorLabel(user);

    if (action === "save-shift-duty-staff") {
      const shiftId = text(body.shiftId, 36);
      const dutyStaffLabel = text(body.dutyStaffLabel, 160) || null;
      const [shift] = await db.update(hospitalityShiftsTable).set({
        dutyStaffLabel,
        updatedAt: new Date(),
      }).where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open"))).returning();
      if (!shift) throw new Error("SHIFT_NOT_OPEN");
      await audit(request, user, "HOSPITALITY_SHIFT_DUTY_STAFF_SAVED", "hospitality_shift", shiftId, `${label} saved the staff-on-duty name for the ${shift.shiftCode} shift.`, {
        dutyStaffLabel,
      });
      return NextResponse.json({ success: true, shift });
    }

    if (action === "record-shift-summary") {
      const shiftId = text(body.shiftId, 36);
      const foodSales = amount(body.foodSales, true);
      const foodCash = amount(body.foodCash, true);
      const legacyBarCash = amount(body.barCash, true);
      const hasCashAtHandTotal = Object.hasOwn(body, "cashAtHandTotal");
      const requestedCashAtHandTotal = hasCashAtHandTotal ? amount(body.cashAtHandTotal, true) : null;
      const cashSalesReceiptTotal = amount(body.cashSalesReceiptTotal, true);
      if (foodSales === null || foodCash === null || cashSalesReceiptTotal === null
        || (hasCashAtHandTotal && requestedCashAtHandTotal === null)
        || (!hasCashAtHandTotal && legacyBarCash === null)) {
        return NextResponse.json({ error: "Enter whole non-negative amounts for food sales, total cash, food allocation and cash receipt totals." }, { status: 400 });
      }
      const cashAtHandTotal = requestedCashAtHandTotal ?? foodCash! + legacyBarCash!;
      if (cashAtHandTotal < foodCash!) {
        return NextResponse.json({ error: "Total cash cannot be less than the amount allocated to Food." }, { status: 400 });
      }
      const barCash = cashAtHandTotal - foodCash!;
      if (!Array.isArray(body.cashlessEntries) || body.cashlessEntries.length > 24) {
        return NextResponse.json({ error: "Add up to 24 current receipts, grouped by Food, Bar or Accommodation and payment method." }, { status: 400 });
      }
      const cashlessEntries: { department: "food" | "bar" | "accommodation"; method: string; methodLabel: string | null; amount: number }[] = [];
      for (const rawEntry of body.cashlessEntries) {
        if (!rawEntry || typeof rawEntry !== "object") return NextResponse.json({ error: "Each cashless total must be an object." }, { status: 400 });
        const row = rawEntry as Record<string, unknown>;
        const department = text(row.department, 8);
        const method = row.method;
        const entryAmount = amount(row.amount);
        const methodLabel = text(row.methodLabel, 80);
        if ((department !== "food" && department !== "bar" && department !== "accommodation") || !isPaymentMethod(method)
          || ((department === "food" || department === "bar") && method === CASH_METHOD)
          || entryAmount === null || (method === "other" && methodLabel.length < 2)) {
          return NextResponse.json({ error: "Each current receipt needs a valid category, payment method and positive whole amount; Food and Bar entries must be cashless." }, { status: 400 });
        }
        cashlessEntries.push({ department, method, methodLabel: method === "other" ? methodLabel : null, amount: entryAmount });
      }
      const consolidatedEntries = [...cashlessEntries.reduce((grouped, entry) => {
        const key = `${entry.department}:${entry.method}:${entry.methodLabel?.toLocaleLowerCase() ?? ""}`;
        const existing = grouped.get(key);
        grouped.set(key, existing ? { ...existing, amount: existing.amount + entry.amount } : { ...entry });
        return grouped;
      }, new Map<string, (typeof cashlessEntries)[number]>()).values()];
      const allAmounts = [foodSales, foodCash, cashAtHandTotal, barCash, cashSalesReceiptTotal, ...cashlessEntries.map((entry) => entry.amount)];
      const cashlessTotal = cashlessEntries.reduce((sum, entry) => sum + entry.amount, 0);
      if (allAmounts.some((value) => !Number.isSafeInteger(value) || value > 2_147_483_647)
        || consolidatedEntries.some((entry) => entry.amount > 2_147_483_647)
        || !Number.isSafeInteger(foodCash! + barCash + cashlessTotal)) {
        return NextResponse.json({ error: "A shift total is too large." }, { status: 400 });
      }
      const summary = await db.transaction(async (tx) => {
        const [shift] = await tx.select().from(hospitalityShiftsTable)
          .where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open")))
          .for("update").limit(1);
        if (!shift) throw new Error("SHIFT_NOT_OPEN");
        const [currentSales, approvedBarExpenses] = await Promise.all([
          tx.select().from(hospitalitySalesTable)
            .where(and(eq(hospitalitySalesTable.shiftId, shiftId), eq(hospitalitySalesTable.kind, "credit"))),
          tx.select({ amount: hospitalityExpensesTable.amount }).from(hospitalityExpensesTable)
            .where(and(
              eq(hospitalityExpensesTable.shiftId, shiftId),
              eq(hospitalityExpensesTable.department, "bar"),
              or(eq(hospitalityExpensesTable.status, "approved"), eq(hospitalityExpensesTable.status, "emergency")),
            )),
        ]);
        const saleIds = currentSales.map((sale) => sale.id);
        const [saleItems, payments] = saleIds.length
          ? await Promise.all([
            tx.select().from(hospitalitySaleItemsTable).where(inArray(hospitalitySaleItemsTable.saleId, saleIds)),
            tx.select().from(hospitalityPaymentsTable).where(inArray(hospitalityPaymentsTable.saleId, saleIds)),
          ])
          : [[], []];
        const unpaidBarTotal = currentSales.reduce((sum, sale) => {
          const barTotal = saleItems.filter((item) => item.saleId === sale.id && item.department === "bar")
            .reduce((itemSum, item) => itemSum + item.amount, 0);
          const barPaid = payments.filter((payment) => payment.saleId === sale.id && payment.department === "bar")
            .reduce((paymentSum, payment) => paymentSum + payment.amount, 0);
          return sum + outstandingBalance(barTotal, barPaid);
        }, 0);
        const barCashless = consolidatedEntries
          .filter((entry) => entry.department === "bar" && entry.method !== CASH_METHOD)
          .reduce((sum, entry) => sum + entry.amount, 0);
        const barExpenseTotal = approvedBarExpenses.reduce((sum, expense) => sum + expense.amount, 0);
        const barSales = hospitalityBarSalesTotal(barCash, barCashless, barExpenseTotal, unpaidBarTotal);
        if (![barSales, foodSales! + barSales].every((value) => Number.isSafeInteger(value) && value <= 2_147_483_647)) {
          throw new Error("SHIFT_TOTAL_TOO_LARGE");
        }
        const [saved] = await tx.insert(hospitalityShiftSummariesTable).values({
          id: randomUUID(),
          shiftId,
          foodSales: foodSales!,
          barSales,
          foodCash: foodCash!,
          barCash,
          cashSalesReceiptTotal: cashSalesReceiptTotal!,
          cashlessEntries: consolidatedEntries,
          updatedById: user.id,
          updatedByLabel: label,
        }).onConflictDoUpdate({
          target: hospitalityShiftSummariesTable.shiftId,
          set: {
            foodSales: foodSales!,
            barSales,
            foodCash: foodCash!,
            barCash,
            cashSalesReceiptTotal: cashSalesReceiptTotal!,
            cashlessEntries: consolidatedEntries,
            updatedById: user.id,
            updatedByLabel: label,
            updatedAt: new Date(),
          },
        }).returning();
        return saved;
      });
      await audit(request, user, "HOSPITALITY_SHIFT_SUMMARY_SAVED", "hospitality_shift", shiftId, `${label} saved end-of-shift food, bar, cash and cashless totals.`, {
        foodSales,
        barSales: summary.barSales,
        cashReceived: cashAtHandTotal,
        foodCash,
        barCash,
        cashlessEntries: consolidatedEntries.length,
      });
      return NextResponse.json({ success: true, summary });
    }

    if (action === "open-shift") {
      const businessDate = text(body.businessDate, 10);
      const shiftCode = text(body.shiftCode, 12);
      const openingCash = amount(body.openingCash ?? 0, true);
      if (!isBusinessDate(businessDate)) return NextResponse.json({ error: "Choose a valid shift date." }, { status: 400 });
      if (shiftCode !== "morning" && shiftCode !== "evening") return NextResponse.json({ error: "Choose the morning or evening shift." }, { status: 400 });
      if (openingCash === null) return NextResponse.json({ error: "Opening cash must be a whole non-negative amount." }, { status: 400 });
      const [shift] = await db.insert(hospitalityShiftsTable).values({
        id: randomUUID(),
        businessDate,
        shiftCode,
        openedById: user.id,
        openedByLabel: label,
        openingCash,
      }).returning();
      await audit(request, user, "HOSPITALITY_SHIFT_OPENED", "hospitality_shift", shift.id, `${label} opened the ${shiftCode} hospitality shift for ${businessDate}.`, { businessDate, shiftCode, openingCash });
      return NextResponse.json({ success: true, shift }, { status: 201 });
    }

    if (action === "save-shift-checks") {
      const shiftId = text(body.shiftId, 36);
      const countedCash = body.countedCash === "" || body.countedCash === null || body.countedCash === undefined
        ? null : amount(body.countedCash, true);
      const mraReceiptTotal = body.mraReceiptTotal === "" || body.mraReceiptTotal === null || body.mraReceiptTotal === undefined
        ? null : amount(body.mraReceiptTotal, true);
      const cashBookReceiptTotal = body.cashBookReceiptTotal === "" || body.cashBookReceiptTotal === null || body.cashBookReceiptTotal === undefined
        ? null : amount(body.cashBookReceiptTotal, true);
      if ((body.countedCash !== "" && body.countedCash !== null && body.countedCash !== undefined && countedCash === null) ||
        (body.mraReceiptTotal !== "" && body.mraReceiptTotal !== null && body.mraReceiptTotal !== undefined && mraReceiptTotal === null) ||
        (body.cashBookReceiptTotal !== "" && body.cashBookReceiptTotal !== null && body.cashBookReceiptTotal !== undefined && cashBookReceiptTotal === null)) {
        return NextResponse.json({ error: "Enter whole non-negative amounts for cash and any receipt totals provided." }, { status: 400 });
      }
      const [shift] = await db.update(hospitalityShiftsTable).set({
        countedCash,
        mraReceiptTotal,
        cashBookReceiptTotal,
        updatedAt: new Date(),
      }).where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open"))).returning();
      if (!shift) throw new Error("SHIFT_NOT_OPEN");
      await audit(request, user, "HOSPITALITY_SHIFT_CHECKS_SAVED", "hospitality_shift", shiftId, `${label} saved declared cash and receipt totals for the ${shift.shiftCode} shift.`, {
        countedCash,
        mraReceiptTotal,
        cashBookReceiptTotal,
      });
      return NextResponse.json({ success: true, shift });
    }

    if (action === "record-sale") {
      const shiftId = text(body.shiftId, 36);
      const kind = text(body.kind, 12);
      const customerName = text(body.customerName, 160);
      const customerPhone = text(body.customerPhone, 40);
      const familyMemberId = text(body.familyMemberId, 36);
      const note = text(body.note, 1000);
      if (!["credit", "family"].includes(kind)) return NextResponse.json({ error: "Routine paid sales are entered as end-of-shift totals. Use customer credit or family use only for itemized exceptions." }, { status: 400 });
      if (kind === "credit" && (customerName.length < 2 || customerPhone.length < 6)) {
        return NextResponse.json({ error: "Credit sales need the customer's name and a contact number." }, { status: 400 });
      }
      if (kind === "family" && !familyMemberId) return NextResponse.json({ error: "Choose the family member for this charge." }, { status: 400 });
      if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
        return NextResponse.json({ error: "Add between one and 30 food or bar items." }, { status: 400 });
      }
      const saleItems: { department: "food" | "bar"; itemName: string; quantity: number; unitPrice: number; amount: number }[] = [];
      for (const rawItem of body.items) {
        if (!rawItem || typeof rawItem !== "object") return NextResponse.json({ error: "Each sale item must be an object." }, { status: 400 });
        const row = rawItem as Record<string, unknown>;
        const itemName = text(row.itemName, 160);
        const department = text(row.department, 8);
        const quantity = amount(row.quantity);
        const unitPrice = amount(row.unitPrice, true);
        if (!itemName || (department !== "food" && department !== "bar") || quantity === null || quantity > 1000 || unitPrice === null) {
          return NextResponse.json({ error: "Each item needs a name, food/bar category, positive quantity and non-negative unit price." }, { status: 400 });
        }
        const lineAmount = quantity * unitPrice;
        if (!Number.isSafeInteger(lineAmount)) return NextResponse.json({ error: "An item total is too large." }, { status: 400 });
        saleItems.push({ department, itemName, quantity, unitPrice, amount: lineAmount });
      }
      const saleTotal = saleItems.reduce((sum, item) => sum + item.amount, 0);
      if (saleTotal < 1 || !Number.isSafeInteger(saleTotal)) return NextResponse.json({ error: "The sale total must be greater than zero." }, { status: 400 });
      if (!Array.isArray(body.payments) || body.payments.length > 8) return NextResponse.json({ error: "Add up to eight payment methods." }, { status: 400 });
      const paymentInputs: { department: "food" | "bar"; method: string; methodLabel: string; amount: number; reference: string }[] = [];
      for (const rawPayment of body.payments) {
        if (!rawPayment || typeof rawPayment !== "object") return NextResponse.json({ error: "Each payment must be an object." }, { status: 400 });
        const row = rawPayment as Record<string, unknown>;
        const method = row.method;
        const department = text(row.department, 8);
        const paymentAmount = amount(row.amount);
        const methodLabel = text(row.methodLabel, 80);
        if (!isPaymentMethod(method) || (department !== "food" && department !== "bar") || paymentAmount === null || (method === "other" && !methodLabel)) {
          return NextResponse.json({ error: "Every payment needs a food/bar allocation, supported method, positive amount, and a label for Other." }, { status: 400 });
        }
        paymentInputs.push({ department, method, methodLabel, amount: paymentAmount, reference: text(row.reference, 96) });
      }
      const tenderTotal = paymentInputs.reduce((sum, payment) => sum + payment.amount, 0);
      const saleTotalsByDepartment = Object.fromEntries(["food", "bar"].map((department) => [
        department,
        saleItems.filter((item) => item.department === department).reduce((sum, item) => sum + item.amount, 0),
      ]));
      const paymentTotalsByDepartment = Object.fromEntries(["food", "bar"].map((department) => [
        department,
        paymentInputs.filter((payment) => payment.department === department).reduce((sum, payment) => sum + payment.amount, 0),
      ]));
      if (kind === "family" && paymentInputs.length) return NextResponse.json({ error: "Family-use charges are recorded separately and cannot be counted as collected cash." }, { status: 400 });
      if (kind === "credit" && paymentInputs.length) return NextResponse.json({ error: "Record the full unpaid bill first, then record collections from the Unpaid accounts section." }, { status: 400 });
      if (kind === "paid" && (tenderTotal !== saleTotal || ["food", "bar"].some((department) => paymentTotalsByDepartment[department] !== saleTotalsByDepartment[department]))) {
        return NextResponse.json({ error: "For a paid sale, tender totals must match the sale total for both food and bar." }, { status: 400 });
      }
      if (kind === "credit" && ["food", "bar"].some((department) => paymentTotalsByDepartment[department] > saleTotalsByDepartment[department])) {
        return NextResponse.json({ error: "Payments cannot exceed the customer's balance in either food or bar." }, { status: 400 });
      }

      const [result] = await db.transaction(async (tx) => {
        const [shift] = await tx.select().from(hospitalityShiftsTable)
          .where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open")))
          .for("update").limit(1);
        if (!shift) throw new Error("SHIFT_NOT_OPEN");
        if (kind === "family") {
          const [member] = await tx.select().from(hospitalityFamilyMembersTable)
            .where(and(eq(hospitalityFamilyMembersTable.id, familyMemberId), eq(hospitalityFamilyMembersTable.isActive, true)))
            .limit(1);
          if (!member) throw new Error("FAMILY_MEMBER_NOT_FOUND");
        }
        const id = randomUUID();
        const reference = `HS-${shift.businessDate.replace(/-/g, "").slice(2)}-${id.slice(0, 6).toUpperCase()}`;
        const [sale] = await tx.insert(hospitalitySalesTable).values({
          id,
          reference,
          shiftId,
          kind,
          customerName: customerName || null,
          customerPhone: customerPhone || null,
          familyMemberId: kind === "family" ? familyMemberId : null,
          createdById: user.id,
          createdByLabel: label,
          note: note || null,
        }).returning();
        const insertedItems = await tx.insert(hospitalitySaleItemsTable).values(
          saleItems.map((item) => ({ id: randomUUID(), saleId: id, ...item })),
        ).returning();
        const insertedPayments = paymentInputs.length
          ? await tx.insert(hospitalityPaymentsTable).values(paymentInputs.map((payment) => ({
            id: randomUUID(),
            shiftId,
            saleId: id,
            department: payment.department,
            method: payment.method,
            methodLabel: payment.method === "other" ? payment.methodLabel : null,
            amount: payment.amount,
            reference: payment.reference || null,
            collectedById: user.id,
            collectedByLabel: label,
          }))).returning()
          : [];
        return [{ sale, items: insertedItems, payments: insertedPayments }];
      });
      await audit(request, user, "HOSPITALITY_SALE_RECORDED", "hospitality_sale", result.sale.id, `${label} recorded ${kind} hospitality sale ${result.sale.reference} for MWK ${saleTotal.toLocaleString()}.`, { kind, total: saleTotal, items: saleItems.length, tenderTotal });
      return NextResponse.json({ success: true, ...result }, { status: 201 });
    }

    if (action === "record-payment") {
      const shiftId = text(body.shiftId, 36);
      const saleId = text(body.saleId, 36);
      const department = text(body.department, 8);
      const method = body.method;
      const paymentAmount = amount(body.amount);
      const methodLabel = text(body.methodLabel, 80);
      const reference = text(body.reference, 96);
      if ((department !== "food" && department !== "bar") || !isPaymentMethod(method) || paymentAmount === null || (method === "other" && !methodLabel)) {
        return NextResponse.json({ error: "Choose a food/bar allocation, supported payment method and positive amount." }, { status: 400 });
      }
      const payment = await db.transaction(async (tx) => {
        const [shift] = await tx.select().from(hospitalityShiftsTable)
          .where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open")))
          .for("update").limit(1);
        if (!shift) throw new Error("SHIFT_NOT_OPEN");
        const [sale] = await tx.select().from(hospitalitySalesTable)
          .where(and(eq(hospitalitySalesTable.id, saleId), eq(hospitalitySalesTable.kind, "credit")))
          .for("update").limit(1);
        if (!sale) throw new Error("CREDIT_SALE_NOT_FOUND");
        const [totalRow] = await tx.select({ total: sql<number>`coalesce(sum(${hospitalitySaleItemsTable.amount}), 0)` })
          .from(hospitalitySaleItemsTable).where(and(eq(hospitalitySaleItemsTable.saleId, saleId), eq(hospitalitySaleItemsTable.department, department)));
        const [paidRow] = await tx.select({ total: sql<number>`coalesce(sum(${hospitalityPaymentsTable.amount}), 0)` })
          .from(hospitalityPaymentsTable).where(and(eq(hospitalityPaymentsTable.saleId, saleId), eq(hospitalityPaymentsTable.department, department)));
        const balance = outstandingBalance(Number(totalRow.total), Number(paidRow.total));
        if (paymentAmount > balance) throw new Error("PAYMENT_EXCEEDS_BALANCE");
        const [inserted] = await tx.insert(hospitalityPaymentsTable).values({
          id: randomUUID(),
          shiftId,
          saleId,
          department,
          method,
          methodLabel: method === "other" ? methodLabel : null,
          amount: paymentAmount,
          reference: reference || null,
          collectedById: user.id,
          collectedByLabel: label,
        }).returning();
        return inserted;
      });
      await audit(request, user, "HOSPITALITY_CREDIT_PAYMENT_RECORDED", "hospitality_sale", saleId, `${label} received MWK ${paymentAmount.toLocaleString()} toward a previous hospitality bill.`, { department, method, reference: reference || null, shiftId });
      return NextResponse.json({ success: true, payment }, { status: 201 });
    }

    if (action === "record-expense") {
      const shiftId = text(body.shiftId, 36);
      const description = text(body.description, 1000);
      const expenseAmount = amount(body.amount);
      const department = text(body.department, 8);
      const method = body.method;
      const paidTo = text(body.paidTo, 160);
      const spentByLabel = text(body.spentByLabel, 160) || label;
      const emergencyReason = text(body.emergencyReason, 1000);
      if (description.length < 3 || expenseAmount === null || !["food", "bar", "general"].includes(department) || !isPaymentMethod(method)) {
        return NextResponse.json({ error: "Enter an expense description, food/bar/general category, positive whole amount and supported payment method." }, { status: 400 });
      }
      const manager = isManagerRole(user.role);
      const approvalRequired = body.approvalRequired === true;
      if (body.emergency === true && !emergencyReason) {
        return NextResponse.json({ error: "Explain why this expense had to be made before approval." }, { status: 400 });
      }
      const status = body.emergency === true ? "emergency" : manager && !approvalRequired ? "approved" : "pending";
      const [expense] = await db.transaction(async (tx) => {
        const [shift] = await tx.select().from(hospitalityShiftsTable)
          .where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open")))
          .for("update").limit(1);
        if (!shift) throw new Error("SHIFT_NOT_OPEN");
        return tx.insert(hospitalityExpensesTable).values({
          id: randomUUID(),
          shiftId,
          description,
          amount: expenseAmount,
          department,
          method,
          paidTo: paidTo || null,
          spentByLabel,
          status,
          requestedById: user.id,
          requestedByLabel: label,
          approvedById: status === "approved" ? user.id : null,
          approvedByLabel: status === "approved" ? label : null,
          emergencyReason: status === "emergency" ? emergencyReason : null,
          reviewedAt: status === "approved" ? new Date() : null,
        }).returning();
      });
      await audit(request, user, "HOSPITALITY_EXPENSE_RECORDED", "hospitality_expense", expense.id, `${label} recorded a MWK ${expenseAmount.toLocaleString()} shift expense for ${spentByLabel} (${status}).`, { amount: expenseAmount, department, status, method, spentByLabel, emergencyReason: emergencyReason || null });
      return NextResponse.json({ success: true, expense }, { status: 201 });
    }

    if (action === "review-expense") {
      if (!isManagerRole(user.role)) return NextResponse.json({ error: "Manager approval is required for shift expenses." }, { status: 403 });
      const expenseId = text(body.expenseId, 36);
      const decision = text(body.decision, 12);
      if (decision !== "approved" && decision !== "rejected") return NextResponse.json({ error: "Choose approve or reject." }, { status: 400 });
      const [expense] = await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(hospitalityExpensesTable)
          .where(and(eq(hospitalityExpensesTable.id, expenseId), eq(hospitalityExpensesTable.status, "pending")))
          .for("update").limit(1);
        if (!existing) throw new Error("PENDING_EXPENSE_NOT_FOUND");
        return tx.update(hospitalityExpensesTable).set({
          status: decision,
            approvedById: decision === "approved" ? user.id : null,
            approvedByLabel: decision === "approved" ? label : null,
          reviewedAt: new Date(),
        }).where(eq(hospitalityExpensesTable.id, expenseId)).returning();
      });
      await audit(request, user, "HOSPITALITY_EXPENSE_REVIEWED", "hospitality_expense", expense.id, `${label} ${decision} shift expense MWK ${expense.amount.toLocaleString()}.`, { decision });
      return NextResponse.json({ success: true, expense });
    }

    if (action === "add-family-member") {
      if (!isManagerRole(user.role)) return NextResponse.json({ error: "Manager access is required to manage the family register." }, { status: 403 });
      const name = text(body.name, 160);
      const phone = text(body.phone, 40);
      const note = text(body.note, 1000);
      if (name.length < 2) return NextResponse.json({ error: "Enter the family member's name." }, { status: 400 });
      const [member] = await db.insert(hospitalityFamilyMembersTable).values({
        id: randomUUID(),
        name,
        phone: phone || null,
        note: note || null,
        createdById: user.id,
        createdByLabel: label,
      }).returning();
      await audit(request, user, "HOSPITALITY_FAMILY_MEMBER_ADDED", "hospitality_family_member", member.id, `${label} added ${name} to the family register.`);
      return NextResponse.json({ success: true, member }, { status: 201 });
    }

    if (action === "deactivate-family-member" || action === "reactivate-family-member") {
      if (!isManagerRole(user.role)) return NextResponse.json({ error: "Manager access is required to manage the family register." }, { status: 403 });
      const familyMemberId = text(body.familyMemberId, 36);
      if (!familyMemberId) return NextResponse.json({ error: "Choose a registered family member." }, { status: 400 });
      const isActive = action === "reactivate-family-member";
      const [member] = await db.update(hospitalityFamilyMembersTable)
        .set({ isActive })
        .where(eq(hospitalityFamilyMembersTable.id, familyMemberId))
        .returning();
      if (!member) return NextResponse.json({ error: "That family member was not found." }, { status: 404 });
      const verb = isActive ? "restored to" : "removed from";
      await audit(
        request,
        user,
        isActive ? "HOSPITALITY_FAMILY_MEMBER_REACTIVATED" : "HOSPITALITY_FAMILY_MEMBER_DEACTIVATED",
        "hospitality_family_member",
        member.id,
        `${label} ${verb} the active family register: ${member.name}. Historical family-use records are retained.`,
      );
      return NextResponse.json({ success: true, member });
    }

    if (action === "close-shift") {
      const shiftId = text(body.shiftId, 36);
      const countedCash = body.countedCash === "" || body.countedCash === null || body.countedCash === undefined
        ? null : amount(body.countedCash, true);
      const mraReceiptTotal = body.mraReceiptTotal === "" || body.mraReceiptTotal === null || body.mraReceiptTotal === undefined
        ? null : amount(body.mraReceiptTotal, true);
      const cashBookReceiptTotal = body.cashBookReceiptTotal === "" || body.cashBookReceiptTotal === null || body.cashBookReceiptTotal === undefined
        ? null : amount(body.cashBookReceiptTotal, true);
      const note = text(body.note, 1000);
      if (countedCash === null || (body.mraReceiptTotal !== "" && body.mraReceiptTotal !== null && body.mraReceiptTotal !== undefined && mraReceiptTotal === null) ||
        (body.cashBookReceiptTotal !== "" && body.cashBookReceiptTotal !== null && body.cashBookReceiptTotal !== undefined && cashBookReceiptTotal === null)) {
        return NextResponse.json({ error: "Enter whole non-negative amounts for cash and any receipt totals provided." }, { status: 400 });
      }
      if (body.declarations !== undefined && (!Array.isArray(body.declarations) || body.declarations.length > DECLARATION_METHODS.length)) {
        return NextResponse.json({ error: "Add valid declared totals for food/bar cash and the cashless methods used." }, { status: 400 });
      }
      const declarations: { method: string; declaredAmount: number; note: string }[] = [];
      const seenMethods = new Set<string>();
      for (const raw of Array.isArray(body.declarations) ? body.declarations : []) {
        if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Each declared tender must be an object." }, { status: 400 });
        const row = raw as Record<string, unknown>;
        const method = row.method;
        const declaredAmount = amount(row.declaredAmount, true);
        if (typeof method !== "string" || !DECLARATION_METHODS.includes(method as (typeof DECLARATION_METHODS)[number]) || declaredAmount === null || seenMethods.has(method)) {
          return NextResponse.json({ error: "Declared totals need unique food/bar cash or cashless methods and non-negative whole amounts." }, { status: 400 });
        }
        seenMethods.add(method);
        declarations.push({ method, declaredAmount, note: text(row.note, 500) });
      }
      const [result] = await db.transaction(async (tx) => {
        const [shift] = await tx.select().from(hospitalityShiftsTable)
          .where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open")))
          .for("update").limit(1);
        if (!shift) throw new Error("SHIFT_NOT_OPEN");
        const [pendingExpense] = await tx.select({ id: hospitalityExpensesTable.id })
          .from(hospitalityExpensesTable)
          .where(and(eq(hospitalityExpensesTable.shiftId, shiftId), eq(hospitalityExpensesTable.status, "pending")))
          .limit(1);
        if (pendingExpense) throw new Error("PENDING_EXPENSES");
        const [summary] = await tx.select({ id: hospitalityShiftSummariesTable.id })
          .from(hospitalityShiftSummariesTable)
          .where(eq(hospitalityShiftSummariesTable.shiftId, shiftId))
          .limit(1);
        if (!summary) throw new Error("SHIFT_SUMMARY_REQUIRED");
        const [closedShift] = await tx.update(hospitalityShiftsTable).set({
          status: "closed",
          closedAt: new Date(),
          closedById: user.id,
          closedByLabel: label,
          countedCash,
          mraReceiptTotal,
          cashBookReceiptTotal,
          note: note || null,
          updatedAt: new Date(),
        }).where(and(eq(hospitalityShiftsTable.id, shiftId), eq(hospitalityShiftsTable.status, "open"))).returning();
        if (declarations.length) {
          await tx.insert(hospitalityShiftDeclarationsTable).values(declarations.map((entry) => ({
            id: randomUUID(),
            shiftId,
            method: entry.method,
            declaredAmount: entry.declaredAmount,
            note: entry.note || null,
            declaredById: user.id,
            declaredByLabel: label,
          })));
        }
        return [closedShift];
      });
      await audit(request, user, "HOSPITALITY_SHIFT_CLOSED", "hospitality_shift", result.id, `${label} closed the ${result.shiftCode} hospitality shift for ${result.businessDate}.`, {
        countedCash,
        mraReceiptTotal,
        cashBookReceiptTotal,
        declaredMethods: declarations.length,
      });
      return NextResponse.json({ success: true, shift: result });
    }

    return NextResponse.json({ error: "Choose a supported sales action." }, { status: 400 });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "SHIFT_NOT_OPEN") return NextResponse.json({ error: "That shift is not open. Refresh and choose an open shift." }, { status: 409 });
      if (error.message === "SHIFT_SUMMARY_REQUIRED") return NextResponse.json({ error: "Save the end-of-shift food/bar and payment totals before closing." }, { status: 409 });
      if (error.message === "SHIFT_TOTAL_TOO_LARGE") return NextResponse.json({ error: "The calculated Bar or daily sales total is too large to save." }, { status: 400 });
      if (error.message === "FAMILY_MEMBER_NOT_FOUND") return NextResponse.json({ error: "That family member is not active in the register." }, { status: 404 });
      if (error.message === "CREDIT_SALE_NOT_FOUND") return NextResponse.json({ error: "The unpaid customer bill was not found." }, { status: 404 });
      if (error.message === "PAYMENT_EXCEEDS_BALANCE") return NextResponse.json({ error: "That payment is greater than the customer's remaining balance." }, { status: 409 });
      if (error.message === "PENDING_EXPENSE_NOT_FOUND") return NextResponse.json({ error: "That expense is no longer waiting for approval." }, { status: 409 });
      if (error.message === "PENDING_EXPENSES") return NextResponse.json({ error: "Review all pending shift expenses before closing the shift." }, { status: 409 });
      if ("code" in error && error.code === "23505") return NextResponse.json({ error: "That shift or reference already exists. Refresh and try again." }, { status: 409 });
    }
    console.error("Hospitality sales action failed", error);
    return NextResponse.json({ error: "Could not save this sales action." }, { status: 500 });
  }
}
