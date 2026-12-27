import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  bookings,
  expensesTable,
  invoicesTable,
  orderItemsTable,
  ordersTable,
} from "@/db/schema";
import { malawiDatePart } from "@/lib/time";

export type MraReportRow = Record<string, string | number | null>;
export type MraCategoryRow = {
  category: string;
  activities: number;
  quantity: number;
  taxableBase: number;
  outputVat: number;
  grossSales: number;
};
export type MraTaxSnapshot = {
  periodFrom: string;
  periodTo: string;
  grossSales: number;
  recordedSalesBase: number;
  outputVat: number;
  inputVatCredit: number;
  netVatDue: number;
  unclassifiedSales: number;
  guestCount: number;
  roomNights: number;
  activityCount: number;
  invoiceCount: number;
  takeawayOrderCount: number;
  activityRows: MraReportRow[];
  categoryRows: MraCategoryRow[];
  inputVatRows: MraReportRow[];
};

type LineItem = { description: string; category: string; qty: number; unitPrice: number; amount: number };

function inPeriod(date: string, from: string, to: string) {
  return date >= from && date <= to;
}

function parseLineItems(value: string): LineItem[] {
  try {
    const items: unknown = JSON.parse(value);
    if (!Array.isArray(items)) return [];
    return items.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const line = item as Record<string, unknown>;
      const amount = Number(line.amount);
      const description = typeof line.description === "string" ? line.description.trim() : "";
      const category = typeof line.category === "string" ? line.category.trim() : "";
      if (/^vat(?:\s|$)/i.test(description) || /^(?:vat|tax)$/i.test(category)) return [];
      const qty = Number.isSafeInteger(Number(line.qty)) && Number(line.qty) > 0 ? Number(line.qty) : 1;
      const unitPrice = Number.isSafeInteger(Number(line.unitPrice)) ? Number(line.unitPrice) : Math.round(amount / qty);
      if (!Number.isSafeInteger(amount)) return [];
      return [{
        description: description || "Unspecified item",
        category: category || "Invoice detail",
        qty,
        unitPrice,
        amount,
      }];
    });
  } catch (error) {
    console.error("Could not parse MRA source invoice line items", error);
    return [];
  }
}

function allocate(total: number, weights: number[]) {
  const weightTotal = weights.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (weights.length === 0) return [];
  if (weightTotal === 0) return [total, ...weights.slice(1).map(() => 0)];
  let allocated = 0;
  return weights.map((weight, index) => {
    const amount = index === weights.length - 1
      ? total - allocated
      : Math.round((total * Math.max(0, weight)) / weightTotal);
    allocated += amount;
    return amount;
  });
}

export async function buildMraTaxSnapshot(periodFrom: string, periodTo: string): Promise<MraTaxSnapshot> {
  const fromInstant = new Date(`${periodFrom}T00:00:00+02:00`);
  const toInstant = new Date(`${periodTo}T00:00:00+02:00`);
  toInstant.setUTCDate(toInstant.getUTCDate() + 1);
  const [invoices, standaloneOrders, expenses] = await Promise.all([
    db.select().from(invoicesTable).where(and(
      inArray(invoicesTable.status, ["sent", "paid"]),
      gte(invoicesTable.issuedAt, fromInstant),
      lt(invoicesTable.issuedAt, toInstant),
    )),
    db.select().from(ordersTable).where(and(
      eq(ordersTable.service, "takeaway"),
      eq(ordersTable.status, "delivered"),
      isNull(ordersTable.bookingId),
      gte(ordersTable.placedAt, fromInstant),
      lt(ordersTable.placedAt, toInstant),
    )),
    db.select().from(expensesTable).where(and(
      gte(expensesTable.spentOn, periodFrom),
      lte(expensesTable.spentOn, periodTo),
      gt(expensesTable.vatAmount, 0),
      isNotNull(expensesTable.vatInvoiceNumber),
    )),
  ]);
  const bookingIds = [...new Set(invoices.flatMap((invoice) => invoice.bookingId ? [invoice.bookingId] : []))];
  const bookingRows = bookingIds.length
    ? await db.select().from(bookings).where(inArray(bookings.id, bookingIds))
    : [];
  const bookingById = new Map(bookingRows.map((booking) => [booking.id, booking]));
  const issuedInvoices = invoices.filter((invoice) => inPeriod(malawiDatePart(invoice.issuedAt), periodFrom, periodTo));
  const deliveredOrders = standaloneOrders.filter((order) => inPeriod(malawiDatePart(order.placedAt), periodFrom, periodTo));
  const orderIds = deliveredOrders.map((order) => order.id);
  const orderItems = orderIds.length
    ? await db.select().from(orderItemsTable).where(and(
      inArray(orderItemsTable.orderId, orderIds),
      ne(orderItemsTable.status, "voided"),
    ))
    : [];
  const itemsByOrderId = new Map<string, typeof orderItems>();
  for (const item of orderItems) {
    const items = itemsByOrderId.get(item.orderId) ?? [];
    items.push(item);
    itemsByOrderId.set(item.orderId, items);
  }

  const activityRows: MraReportRow[] = [];
  const categoryTotals = new Map<string, MraCategoryRow>();
  let grossSales = 0;
  let recordedSalesBase = 0;
  let outputVat = 0;
  let unclassifiedSales = 0;
  let roomNights = 0;
  const guestGroups = new Map<string, number>();

  const appendActivity = (record: {
    date: string;
    source: string;
    reference: string;
    guest: string;
    phone: string;
    booking: string;
    room: string;
    taxRateBp: number | null;
    taxInclusive: boolean | null;
    gross: number;
    vat: number;
    lines: LineItem[];
  }) => {
    const taxableBase = Math.max(0, record.gross - record.vat);
    const lineTotal = record.lines.reduce((sum, line) => sum + line.amount, 0);
    const vatShares = allocate(record.vat, record.lines.map((line) => line.amount));
    const snapshotComplete = record.taxRateBp !== null && record.taxInclusive !== null;
    if (!snapshotComplete) unclassifiedSales += record.gross;
    grossSales += record.gross;
    outputVat += record.vat;
    recordedSalesBase += taxableBase;

    record.lines.forEach((line, index) => {
      const lineVat = vatShares[index] ?? 0;
      const lineBase = record.source === "POS" && record.taxInclusive ? line.amount - lineVat : line.amount;
      const lineGross = lineBase + lineVat;
      const existing = categoryTotals.get(line.category) ?? {
        category: line.category,
        activities: 0,
        quantity: 0,
        taxableBase: 0,
        outputVat: 0,
        grossSales: 0,
      };
      existing.activities += 1;
      existing.quantity += line.qty;
      existing.taxableBase += lineBase;
      existing.outputVat += lineVat;
      existing.grossSales += lineGross;
      categoryTotals.set(line.category, existing);
      activityRows.push({
        date: record.date,
        source: record.source,
        reference: record.reference,
        guest: record.guest,
        phone: record.phone,
        booking: record.booking,
        room: record.room,
        category: line.category,
        activity: line.description,
        quantity: line.qty,
        unitPrice: line.unitPrice,
        taxableBase: lineBase,
        outputVat: lineVat,
        grossSales: lineGross,
        taxRate: record.taxRateBp === null ? "Not recorded" : `${(record.taxRateBp / 100).toFixed(2)}%`,
        taxBasis: record.taxInclusive === null ? "Not recorded" : record.taxInclusive ? "Included" : "Added",
        taxClassification: snapshotComplete ? "Recorded" : "Incomplete tax snapshot",
      });
    });

    const baseAdjustment = taxableBase - record.lines.reduce((sum, line, index) => {
      if (record.source === "POS" && record.taxInclusive) return sum + line.amount - (vatShares[index] ?? 0);
      return sum + line.amount;
    }, 0);
    const grossAdjustment = record.gross - (taxableBase + record.vat);
    const adjustmentGross = baseAdjustment + grossAdjustment;
    if (adjustmentGross !== 0 || record.lines.length === 0) {
      const existing = categoryTotals.get("Reconciliation adjustment") ?? {
        category: "Reconciliation adjustment",
        activities: 0,
        quantity: 0,
        taxableBase: 0,
        outputVat: 0,
        grossSales: 0,
      };
      existing.activities += 1;
      existing.taxableBase += baseAdjustment;
      existing.grossSales += adjustmentGross;
      categoryTotals.set("Reconciliation adjustment", existing);
      activityRows.push({
        date: record.date,
        source: record.source,
        reference: record.reference,
        guest: record.guest,
        phone: record.phone,
        booking: record.booking,
        room: record.room,
        category: "Reconciliation adjustment",
        activity: lineTotal === 0 ? "No item detail was saved" : "Adjustment to match the source document total",
        quantity: 1,
        unitPrice: adjustmentGross,
        taxableBase: baseAdjustment,
        outputVat: 0,
        grossSales: adjustmentGross,
        taxRate: record.taxRateBp === null ? "Not recorded" : `${(record.taxRateBp / 100).toFixed(2)}%`,
        taxBasis: record.taxInclusive === null ? "Not recorded" : record.taxInclusive ? "Included" : "Added",
        taxClassification: snapshotComplete ? "Reconciled" : "Incomplete tax snapshot",
      });
    }
  };

  for (const invoice of issuedInvoices) {
    const date = malawiDatePart(invoice.issuedAt);
    const booking = invoice.bookingId ? bookingById.get(invoice.bookingId) : undefined;
    const base = Math.max(0, invoice.totalAmount - invoice.taxAmount);
    const lines = parseLineItems(invoice.lineItemsJson);
    if (lines.length === 0) {
      lines.push({
        description: `Stay: ${invoice.roomType} · ${invoice.nights} night${invoice.nights === 1 ? "" : "s"} (invoice item detail unavailable)`,
        category: "Unitemized stay",
        qty: Math.max(1, invoice.nights),
        unitPrice: invoice.nights > 0 ? Math.round(base / invoice.nights) : base,
        amount: base,
      });
    }
    appendActivity({
      date,
      source: "Invoice",
      reference: invoice.invoiceNumber,
      guest: invoice.guestName,
      phone: invoice.guestPhone ?? "",
      booking: invoice.bookingRef,
      room: invoice.roomType,
      taxRateBp: invoice.taxRateBp,
      taxInclusive: invoice.taxInclusive,
      gross: invoice.totalAmount,
      vat: invoice.taxAmount,
      lines,
    });
    roomNights += Math.max(0, invoice.nights);
    const guestGroup = invoice.bookingId ?? invoice.invoiceNumber;
    if (!guestGroups.has(guestGroup)) {
      guestGroups.set(guestGroup, Math.max(1, (booking?.adults ?? 1) + (booking?.children ?? 0)));
    }
  }

  for (const order of deliveredOrders) {
    const lines = (itemsByOrderId.get(order.id) ?? []).map((item) => ({
      description: item.name,
      category: "Food & beverage",
      qty: item.qty,
      unitPrice: item.unitPrice,
      amount: item.amount,
    }));
    if (lines.length === 0) {
      const taxableBase = Math.max(0, order.total - order.taxAmount);
      const lineAmount = order.taxInclusive ? order.total : taxableBase;
      lines.push({
        description: "POS order (item details unavailable)",
        category: "Unclassified POS",
        qty: 1,
        unitPrice: lineAmount,
        amount: lineAmount,
      });
    }
    appendActivity({
      date: malawiDatePart(order.placedAt),
      source: "POS",
      reference: order.orderNumber,
      guest: order.guestName ?? "Walk-in guest",
      phone: order.guestPhone ?? "",
      booking: "",
      room: "Takeaway",
      taxRateBp: order.taxRateBp,
      taxInclusive: order.taxInclusive,
      gross: order.total,
      vat: order.taxAmount,
      lines,
    });
  }

  const inputVatExpenses = expenses
    .filter((expense) => Boolean(expense.vatInvoiceNumber?.trim()));
  const inputVatCredit = inputVatExpenses.reduce((sum, expense) => sum + expense.vatAmount, 0);

  return {
    periodFrom,
    periodTo,
    grossSales,
    recordedSalesBase,
    outputVat,
    inputVatCredit,
    netVatDue: outputVat - inputVatCredit,
    unclassifiedSales,
    guestCount: [...guestGroups.values()].reduce((sum, count) => sum + count, 0),
    roomNights,
    activityCount: issuedInvoices.length + deliveredOrders.length,
    invoiceCount: issuedInvoices.length,
    takeawayOrderCount: deliveredOrders.length,
    inputVatRows: inputVatExpenses
      .sort((a, b) => b.spentOn.localeCompare(a.spentOn) || a.description.localeCompare(b.description))
      .map((expense) => ({
        date: expense.spentOn,
        category: expense.category,
        description: expense.description,
        supplier: expense.paidTo ?? "Not recorded",
        taxInvoice: expense.vatInvoiceNumber,
        expenseAmount: expense.amount,
        inputVat: expense.vatAmount,
      })),
    activityRows: activityRows.sort((a, b) =>
      String(b.date).localeCompare(String(a.date)) || String(a.reference).localeCompare(String(b.reference)),
    ),
    categoryRows: [...categoryTotals.values()].sort((a, b) => b.grossSales - a.grossSales),
  };
}
