"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, Beer, CheckCircle2, CreditCard, Download, Loader2, Mail, Plus, Printer, RefreshCw, ShieldCheck, Utensils, Wallet } from "lucide-react";
import Image from "next/image";
import { adminFetch } from "@/lib/admin-action-client";
import { hospitalityBarSalesTotal } from "@/lib/hospitality-ledger";
import { createBalancingReportPdf, type BalancingPdfReport } from "@/lib/hospitality-report-pdf";
import { malawiDatePart } from "@/lib/time";

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "airtel_money", label: "Airtel Money" },
  { value: "tnm_mpamba", label: "TNM Mpamba" },
  { value: "national_bank_pos", label: "National Bank Visa / POS" },
  { value: "fcb_transfer", label: "FCB transfer" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Other card / POS" },
  { value: "other", label: "Other" },
] as const;
const DECLARATIONS = [
  { value: "food_cash", label: "Food cash" },
  { value: "bar_cash", label: "Bar cash" },
  ...METHODS.filter((method) => method.value !== "cash").map((method) => ({ value: method.value, label: method.label })),
];

type Method = (typeof METHODS)[number]["value"];
type CashlessDepartment = "food" | "bar" | "accommodation";
type CashlessDraft = { department: CashlessDepartment; method: Method; amount: string; methodLabel: string };
type CashlessEntry = { department: CashlessDepartment; method: string; methodLabel: string | null; amount: number };
type SaleItem = { id: string; department: "food" | "bar"; itemName: string; quantity: number; unitPrice: number; amount: number };
type Payment = { id: string; shiftId: string; saleId: string; department: "food" | "bar"; method: Method; methodLabel: string | null; amount: number; reference: string | null; receivedAt: string };
type Sale = {
  id: string;
  reference: string;
  kind: "paid" | "credit" | "family";
  customerName: string | null;
  customerPhone: string | null;
  familyMemberId: string | null;
  createdByLabel: string;
  createdAt: string;
  total: number;
  amountPaid: number;
  balanceDue: number;
  balanceByDepartment: { food: number; bar: number };
  items: SaleItem[];
  payments: Payment[];
};
type Expense = {
  id: string;
  shiftId: string;
  description: string;
  amount: number;
  department: "food" | "bar" | "general";
  method: Method;
  paidTo: string | null;
  spentByLabel: string | null;
  status: "pending" | "approved" | "rejected" | "emergency";
  requestedByLabel: string;
  approvedByLabel: string | null;
  emergencyReason: string | null;
  createdAt: string;
};
type Shift = {
  id: string;
  businessDate: string;
  shiftCode: "morning" | "evening";
  status: "open" | "closed";
  openedByLabel: string;
  dutyStaffLabel: string | null;
  closedByLabel: string | null;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  countedCash: number | null;
  mraReceiptTotal: number | null;
  cashBookReceiptTotal: number | null;
  note: string | null;
  sales: Sale[];
  payments: Payment[];
  expenses: Expense[];
  declarations: { id: string; method: string; declaredAmount: number; note: string | null }[];
  summary: {
    id: string;
    foodSales: number;
    barSales: number;
    foodCash: number;
    barCash: number;
    cashSalesReceiptTotal: number;
    cashlessEntries: CashlessEntry[];
    updatedByLabel: string;
    updatedAt: string;
  } | null;
  totals: {
    foodSales: number;
    barSales: number;
    grossSales: number;
    creditSales: number;
    familyCharges: number;
    receipts: number;
    oldBalanceCollected: number;
    cashReceived: number;
    foodCash: number;
    barCash: number;
    foodCashless: number;
    barCashless: number;
    currentCashlessSales: number;
    accommodationReceived: number;
    cashSalesReceiptTotal: number | null;
    cashSalesReceiptVariance: number | null;
    cashlessExpected: number;
    cashlessDeclared: number;
    totalExpenses: number;
    pendingExpenses: number;
    expectedCash: number;
    cashVariance: number | null;
    tenderTotals: Record<string, number>;
    declaredByMethod: Record<string, number>;
    expectedByMethod: Record<string, number>;
    cashlessEntries: CashlessEntry[];
  };
};
type FamilyMember = { id: string; name: string; phone: string | null; note: string | null; isActive: boolean };
type FamilyUseRecord = Sale & { businessDate: string; shiftCode: "morning" | "evening" };
type Data = { date: string; month?: string | null; shifts: Shift[]; familyMembers: FamilyMember[]; unpaidSales: Sale[]; familyReport: FamilyUseRecord[]; familyReportMonth: string | null };
type ItemDraft = { department: "food" | "bar"; itemName: string; quantity: string; unitPrice: string };
type PaymentDraft = { department: "food" | "bar"; method: Method; amount: string; methodLabel: string; reference: string };

const money = (value: number) => `MWK ${Math.round(value || 0).toLocaleString("en-US")}`;
const today = () => malawiDatePart();
const formatBusinessDate = (value: string) => new Date(`${value}T12:00:00+02:00`).toLocaleDateString("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Blantyre",
});
const formatBusinessMonth = (value: string) => new Date(`${value}-01T12:00:00+02:00`).toLocaleDateString("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "Africa/Blantyre",
});
const formatBusinessTime = (value: string) => new Date(value).toLocaleTimeString("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Blantyre",
});
const emptyItem = (): ItemDraft => ({ department: "food", itemName: "", quantity: "1", unitPrice: "" });
const emptyPayment = (): PaymentDraft => ({ department: "food", method: "cash", amount: "", methodLabel: "", reference: "" });
const emptyCashless = (): CashlessDraft => ({ department: "bar", method: "airtel_money", amount: "", methodLabel: "" });
const BALANCE_SHEET_CASHLESS_ROWS: CashlessDraft[] = [
  { department: "bar", method: "airtel_money", amount: "", methodLabel: "" },
  { department: "bar", method: "other", amount: "", methodLabel: "AIRTEL MONEY 0998688332" },
  { department: "bar", method: "national_bank_pos", amount: "", methodLabel: "" },
  { department: "bar", method: "other", amount: "", methodLabel: "MO 1006458447" },
  { department: "bar", method: "card", amount: "", methodLabel: "" },
];
const methodLabel = (method: string) => METHODS.find((item) => item.value === method)?.label ?? method.replaceAll("_", " ");
const balanceSheetMethodLabel = (method: string) => {
  if (method === "airtel_money") return "AIRTEL MONEY AGENT";
  if (method === "national_bank_pos") return "NATIONAL BANK VISA";
  if (method === "card" || method === "fcb_transfer") return "FCB VISA";
  return methodLabel(method).toLocaleUpperCase();
};
const sumCashless = (rows: Pick<CashlessDraft, "department" | "method" | "amount">[], department?: CashlessDepartment, method?: Method) =>
  rows.reduce((total, row) => total + ((!department || row.department === department) && (!method || row.method === method) ? Number(row.amount) || 0 : 0), 0);
const DEMO_PDF_REPORT: BalancingPdfReport = {
  date: "2026-03-16",
  shiftLabel: "Evening · 14:00–close",
  status: "DEMO EXAMPLE",
  openedBy: "Demo staff member",
  closedBy: "Demo manager",
  dutyStaffLabel: "Demo bartender",
  foodSales: 1_250_000,
  barSales: 875_000,
  foodCash: 840_000,
  barCash: 620_000,
  cashlessTotal: 481_000,
  accommodationReceived: 0,
  cashlessEntries: [
    { department: "Food", method: "Airtel Money", amount: 120_000 },
    { department: "Food", method: "TNM Mpamba", amount: 60_000 },
    { department: "Food", method: "FCB transfer", amount: 45_000 },
    { department: "Bar", method: "Airtel Money", amount: 81_000 },
    { department: "Bar", method: "National Bank Visa / POS", amount: 95_000 },
    { department: "Bar", method: "TNM Mpamba", amount: 80_000 },
  ],
  grossSales: 2_125_000,
  receipts: 1_941_000,
  oldBalanceCollected: 0,
  familyCharges: 80_000,
  unpaidDue: 104_000,
  expectedCash: 1_420_000,
  openingCash: 50_000,
  cashReceived: 1_460_000,
  cashExpenses: 90_000,
  countedCash: 1_415_000,
  cashVariance: -5_000,
  cashSalesReceiptTotal: 1_460_000,
  mraReceiptTotal: 1_941_000,
  cashBookReceiptTotal: 1_941_000,
  salesDifference: 0,
  expenses: [
    { description: "Food stock top-up", department: "food", amount: 60_000, status: "approved", paidTo: "Market supplier · Demo staff" },
    { description: "Bar gas refill", department: "bar", amount: 30_000, status: "approved", paidTo: "Gas supplier · Demo staff" },
  ],
  unpaid: [{ name: "Grace Banda", phone: "0999 123 456", items: "2 × lunch · 1 × soft drink", amount: 104_000 }],
  familyUse: [{ name: "Banda family", items: "1 × family meal · 2 × water", amount: 80_000 }],
};

function balancingPdfReport(shift: Shift, familyMembers: FamilyMember[]): BalancingPdfReport {
  const unpaid = shift.sales.filter((sale) => sale.kind === "credit" && sale.balanceDue > 0);
  const familyUse = shift.sales.filter((sale) => sale.kind === "family");
  const previousBalancePayments = shift.payments.filter((payment) => !shift.sales.some((sale) => sale.id === payment.saleId));
  const cashlessEntries = [
    ...shift.totals.cashlessEntries.map((entry) => ({
      department: entry.department,
      method: entry.method === "other" ? entry.methodLabel ?? "Other" : methodLabel(entry.method),
      amount: entry.amount,
    })),
    ...previousBalancePayments.filter((payment) => payment.method !== "cash").map((payment) => ({
      department: payment.department,
      method: `Previous bill · ${methodLabel(payment.method)}`,
      amount: payment.amount,
    })),
  ];
  return {
    date: shift.businessDate,
    shiftLabel: shift.shiftCode === "morning" ? "Morning · 06:00–14:00" : "Evening · 14:00–close",
    status: shift.status === "closed" ? "CLOSED" : "IN PROGRESS",
    openedBy: shift.openedByLabel,
    closedBy: shift.closedByLabel ?? "Not closed",
    dutyStaffLabel: shift.dutyStaffLabel ?? "",
    foodSales: shift.totals.foodSales,
    barSales: shift.totals.barSales,
    foodCash: shift.totals.foodCash,
    barCash: shift.totals.barCash,
    cashlessTotal: shift.totals.cashlessExpected,
    accommodationReceived: shift.totals.accommodationReceived,
    cashlessEntries,
    grossSales: shift.totals.grossSales,
    receipts: shift.totals.receipts,
    oldBalanceCollected: shift.totals.oldBalanceCollected,
    familyCharges: shift.totals.familyCharges,
    unpaidDue: unpaid.reduce((sum, sale) => sum + sale.balanceDue, 0),
    expectedCash: shift.totals.expectedCash,
    openingCash: shift.openingCash,
    cashReceived: shift.totals.cashReceived,
    cashExpenses: shift.expenses.filter((expense) => ["approved", "emergency"].includes(expense.status) && expense.method === "cash").reduce((sum, expense) => sum + expense.amount, 0),
    countedCash: shift.countedCash,
    cashVariance: shift.totals.cashVariance,
    cashSalesReceiptTotal: shift.totals.cashSalesReceiptTotal,
    mraReceiptTotal: shift.mraReceiptTotal,
    cashBookReceiptTotal: shift.cashBookReceiptTotal,
    salesDifference: shift.totals.grossSales - (shift.totals.receipts - shift.totals.oldBalanceCollected + unpaid.reduce((sum, sale) => sum + sale.balanceDue, 0) + shift.totals.familyCharges),
    expenses: shift.expenses.map((expense) => ({
      description: expense.description,
      department: expense.department,
      amount: expense.amount,
      status: expense.status,
      paidTo: [expense.paidTo, expense.spentByLabel ?? expense.requestedByLabel].filter(Boolean).join(" · "),
    })),
    unpaid: unpaid.map((sale) => ({
      name: sale.customerName ?? "Customer",
      phone: sale.customerPhone ?? "No contact",
      items: sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", "),
      amount: sale.balanceDue,
    })),
    familyUse: familyUse.map((sale) => ({
      name: familyMembers.find((member) => member.id === sale.familyMemberId)?.name ?? "Family member",
      items: sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", "),
      amount: sale.total,
    })),
  };
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

export function HospitalitySalesConsole({
  view,
  canManage,
  canWrite,
  canEmailReports,
}: {
  view: string;
  canManage: boolean;
  canWrite: boolean;
  canEmailReports: boolean;
}) {
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(today().slice(0, 7));
  const [data, setData] = useState<Data | null>(null);
  const [selectedShiftId, setSelectedShiftId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openingCash, setOpeningCash] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [familyMemberId, setFamilyMemberId] = useState("");
  const [saleNote, setSaleNote] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([emptyItem()]);
  const [expenseForm, setExpenseForm] = useState({ description: "", amount: "", department: "general" as Expense["department"], method: "cash" as Method, paidTo: "", spentByLabel: "", emergency: false, emergencyReason: "", approvalRequired: false });
  const [familyForm, setFamilyForm] = useState({ name: "", phone: "", note: "" });
  const [repayments, setRepayments] = useState<Record<string, PaymentDraft>>({});
  const [closeForm, setCloseForm] = useState({ countedCash: "", mraReceiptTotal: "", cashBookReceiptTotal: "", note: "" });
  const [summaryForm, setSummaryForm] = useState({ foodSales: "", cashAtHandTotal: "", foodCash: "", cashSalesReceiptTotal: "" });
  const [dutyStaffLabel, setDutyStaffLabel] = useState("");
  const [cashlessRows, setCashlessRows] = useState<CashlessDraft[]>([emptyCashless()]);
  const [demoPreview, setDemoPreview] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const periodQuery = view === "archive"
        ? new URLSearchParams({ month })
        : new URLSearchParams({ date });
      if (view === "family") periodQuery.set("familyMonth", month);
      const response = await adminFetch(`/api/admin/hospitality-sales?${periodQuery}`, { cache: "no-store" });
      const result = await response.json() as Data & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not load shift sales.");
      setData(result);
      setSelectedShiftId((current) =>
        result.shifts.find((shift) => shift.id === current)?.id
        ?? result.shifts.find((shift) => shift.status === "open")?.id
        ?? result.shifts[0]?.id
        ?? "",
      );
      setLoading(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load shift sales.");
      setLoading(false);
    }
  }, [date, month, view]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedShift = data?.shifts.find((shift) => shift.id === selectedShiftId) ?? null;
  const openShift = data?.shifts.find((shift) => shift.id === selectedShiftId && shift.status === "open") ?? null;
  const openedShiftCodes = new Set((data?.shifts ?? []).map((shift) => shift.shiftCode));
  useEffect(() => {
    if (!selectedShift) return;
    setCloseForm({
      countedCash: selectedShift.countedCash === null ? "" : String(selectedShift.countedCash),
      mraReceiptTotal: selectedShift.mraReceiptTotal === null ? "" : String(selectedShift.mraReceiptTotal),
      cashBookReceiptTotal: selectedShift.cashBookReceiptTotal === null ? "" : String(selectedShift.cashBookReceiptTotal),
      note: selectedShift.note ?? "",
    });
    setSummaryForm({
      foodSales: selectedShift.summary ? String(selectedShift.summary.foodSales) : "",
      cashAtHandTotal: selectedShift.summary ? String(selectedShift.summary.foodCash + selectedShift.summary.barCash) : "",
      foodCash: selectedShift.summary ? String(selectedShift.summary.foodCash) : "",
      cashSalesReceiptTotal: selectedShift.summary ? String(selectedShift.summary.cashSalesReceiptTotal) : "",
    });
    setDutyStaffLabel(selectedShift.dutyStaffLabel ?? "");
    const savedCashlessRows = selectedShift.summary?.cashlessEntries.length
      ? selectedShift.summary.cashlessEntries.map((entry) => ({
        department: entry.department,
        method: (entry.method as CashlessDraft["method"]),
        amount: String(entry.amount),
        methodLabel: entry.methodLabel ?? "",
      }))
      : [];
    if (view === "sheet" && selectedShift.status === "open") {
      const missingSheetRows = BALANCE_SHEET_CASHLESS_ROWS.filter((template) => !savedCashlessRows.some((entry) =>
        entry.method === template.method && entry.methodLabel === template.methodLabel,
      ));
      setCashlessRows([...savedCashlessRows, ...missingSheetRows]);
    } else {
      setCashlessRows(savedCashlessRows);
    }
  }, [selectedShift, view]);

  const dayTotals = useMemo(() => (data?.shifts ?? []).reduce((total, shift) => ({
    food: total.food + shift.totals.foodSales,
    bar: total.bar + shift.totals.barSales,
    receipts: total.receipts + shift.totals.receipts,
    expenses: total.expenses + shift.totals.totalExpenses,
    family: total.family + shift.totals.familyCharges,
    credit: total.credit + shift.totals.creditSales,
  }), { food: 0, bar: 0, receipts: 0, expenses: 0, family: 0, credit: 0 }), [data]);

  const familyMonthlyTotals = useMemo(() => {
    const totals = new Map<string, { memberId: string; name: string; count: number; amount: number }>();
    for (const sale of data?.familyReport ?? []) {
      if (!sale.familyMemberId) continue;
      const member = data?.familyMembers.find((candidate) => candidate.id === sale.familyMemberId);
      const current = totals.get(sale.familyMemberId) ?? {
        memberId: sale.familyMemberId,
        name: member?.name ?? "Family member",
        count: 0,
        amount: 0,
      };
      current.count += 1;
      current.amount += sale.total;
      totals.set(sale.familyMemberId, current);
    }
    return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [data?.familyMembers, data?.familyReport]);

  const perform = async (payload: Record<string, unknown>, successMessage: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await adminFetch("/api/admin/hospitality-sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as { error?: string; shift?: { id: string } };
      if (!response.ok) throw new Error(result.error ?? "Could not save this sales record.");
      if (result.shift?.id) setSelectedShiftId(result.shift.id);
      setNotice(successMessage);
      await load();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save this sales record.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openNewShift = async (shiftCode: "morning" | "evening") => {
    const success = await perform({
      action: "open-shift",
      businessDate: date,
      shiftCode,
      openingCash: Number(openingCash || 0),
    }, `${shiftCode === "morning" ? "Morning" : "Evening"} shift opened.`);
    if (success) setOpeningCash("");
  };

  const saleTotal = items.reduce((sum, item) => {
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    return sum + (Number.isSafeInteger(quantity) && Number.isSafeInteger(unitPrice) ? quantity * unitPrice : 0);
  }, 0);

  const recordSale = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!openShift) return;
    const currentKind = view === "family" ? "family" : "credit";
    if (currentKind === "credit" && (
      !customerName.trim() ||
      !customerPhone.trim() ||
      !items.length ||
      items.some((item) => !item.itemName.trim() || !Number.isSafeInteger(Number(item.unitPrice)) || Number(item.unitPrice) <= 0)
    )) {
      setError("Enter the customer name, contact number, item description, and a positive amount.");
      return;
    }
    const success = await perform({
      action: "record-sale",
      shiftId: openShift.id,
      kind: currentKind,
      customerName,
      customerPhone,
      familyMemberId,
      note: saleNote,
      items: items.map((item) => ({
        department: item.department,
        itemName: item.itemName,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
      })),
      payments: [],
    }, `${currentKind === "family" ? "Family use" : currentKind === "credit" ? "Customer credit" : "Paid sale"} recorded.`);
    if (success) {
      setCustomerName("");
      setCustomerPhone("");
      setFamilyMemberId("");
      setSaleNote("");
      setItems([emptyItem()]);
    }
  };

  const saveShiftSummary = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!openShift) return;
    const cashAtHandTotal = Number(summaryForm.cashAtHandTotal || 0);
    const foodCash = Number(summaryForm.foodCash || 0);
    if (!Number.isSafeInteger(cashAtHandTotal) || !Number.isSafeInteger(foodCash) || foodCash > cashAtHandTotal) {
      setError("Food cash cannot be greater than the total Food and Bar cash at hand.");
      return;
    }
    const enteredCashlessRows = cashlessRows.filter((row) => row.amount.trim());
    if (enteredCashlessRows.some((row) =>
      !Number.isSafeInteger(Number(row.amount)) || Number(row.amount) < 0 || Number(row.amount) > 2_147_483_647,
    )) {
      setError("Enter whole non-negative amounts for cashless payments.");
      return;
    }
    if (enteredCashlessRows.some((row) => Number(row.amount) > 0 && row.method === "other" && row.methodLabel.trim().length < 2)) {
      setError("Enter at least two characters for each custom cashless payment name.");
      return;
    }
    const cashlessEntries = enteredCashlessRows
      .filter((row) => Number(row.amount) > 0)
      .map((row) => ({ ...row, amount: Number(row.amount) }));
    const barCash = cashAtHandTotal - foodCash;
    const barCashless = sumCashless(cashlessRows, "bar");
    const barExpenses = openShift.expenses
      .filter((expense) => expense.department === "bar" && ["approved", "emergency"].includes(expense.status))
      .reduce((total, expense) => total + expense.amount, 0);
    const unpaidBar = openShift.sales
      .filter((sale) => sale.kind === "credit")
      .reduce((total, sale) => total + sale.balanceByDepartment.bar, 0);
    await perform({
      action: "record-shift-summary",
      shiftId: openShift.id,
      foodSales: Number(summaryForm.foodSales || 0),
      cashAtHandTotal,
      foodCash,
      barCash,
      barSales: hospitalityBarSalesTotal(barCash, barCashless, barExpenses, unpaidBar),
      cashSalesReceiptTotal: Number(summaryForm.cashSalesReceiptTotal || 0),
      cashlessEntries,
    }, "End-of-shift sales and payment totals saved.");
  };

  const saveDutyStaff = async () => {
    if (!openShift) return;
    await perform({
      action: "save-shift-duty-staff",
      shiftId: openShift.id,
      dutyStaffLabel: dutyStaffLabel.trim() || null,
    }, "Staff on duty saved for this shift.");
  };

  const addExpense = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!openShift) return;
    if (!expenseForm.amount.trim() || Number(expenseForm.amount) <= 0 || expenseForm.description.trim().length < 3) {
      setError("Enter an expense amount and a description of at least three characters.");
      return;
    }
    const success = await perform({
      action: "record-expense",
      shiftId: openShift.id,
      description: expenseForm.description,
      amount: Number(expenseForm.amount),
      department: expenseForm.department,
      method: expenseForm.method,
      paidTo: expenseForm.paidTo,
      spentByLabel: expenseForm.spentByLabel,
      emergency: expenseForm.emergency,
      emergencyReason: expenseForm.emergencyReason,
      approvalRequired: expenseForm.approvalRequired,
    }, "Shift expense recorded with its approval status.");
    if (success) setExpenseForm({ description: "", amount: "", department: "general", method: "cash", paidTo: "", spentByLabel: "", emergency: false, emergencyReason: "", approvalRequired: false });
  };

  const addFamilyMember = async (event: FormEvent) => {
    event.preventDefault();
    const success = await perform({ action: "add-family-member", ...familyForm }, "Family member added to the register.");
    if (success) setFamilyForm({ name: "", phone: "", note: "" });
  };

  const updateFamilyMemberStatus = async (member: FamilyMember) => {
    const action = member.isActive ? "deactivate-family-member" : "reactivate-family-member";
    await perform(
      { action, familyMemberId: member.id },
      member.isActive
        ? `${member.name} removed from the active register. Past family-use records are retained.`
        : `${member.name} restored to the active register.`,
    );
  };

  const collectOldBill = async (event: FormEvent, sale: Sale) => {
    event.preventDefault();
    if (!openShift) return;
    const draft = repayments[sale.id] ?? { ...emptyPayment(), department: sale.balanceByDepartment.food > 0 ? "food" as const : "bar" as const };
    const success = await perform({
      action: "record-payment",
      shiftId: openShift.id,
      saleId: sale.id,
      department: draft.department,
      method: draft.method,
      amount: Number(draft.amount),
      methodLabel: draft.methodLabel,
      reference: draft.reference,
    }, `Payment recorded against ${sale.reference}.`);
    if (success) setRepayments((current) => ({ ...current, [sale.id]: emptyPayment() }));
  };

  const reviewExpense = async (expense: Expense, decision: "approved" | "rejected") => {
    await perform({ action: "review-expense", expenseId: expense.id, decision }, `Expense ${decision}.`);
  };

  const finalizeShift = async () => {
    if (!openShift) return;
    await perform({
      action: "close-shift",
      shiftId: openShift.id,
      countedCash: Number(closeForm.countedCash),
      mraReceiptTotal: closeForm.mraReceiptTotal,
      cashBookReceiptTotal: closeForm.cashBookReceiptTotal,
      note: closeForm.note,
    }, "Shift closed. Its declared cash and receipt totals are available for reconciliation.");
  };

  const closeShift = async (event: FormEvent) => {
    event.preventDefault();
    await finalizeShift();
  };

  const saveShiftChecks = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!openShift) return;
    await perform({
      action: "save-shift-checks",
      shiftId: openShift.id,
      countedCash: closeForm.countedCash,
      mraReceiptTotal: closeForm.mraReceiptTotal,
      cashBookReceiptTotal: closeForm.cashBookReceiptTotal,
    }, "Declared cash and receipt totals saved. The shift remains open.");
  };

  const downloadShiftPdf = async (shift?: Shift) => {
    try {
      const report = shift ? balancingPdfReport(shift, data?.familyMembers ?? []) : DEMO_PDF_REPORT;
      const bytes = await createBalancingReportPdf(report);
      const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `sunrise-balancing-${report.date}-${shift?.shiftCode ?? "demo"}.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(caught instanceof Error ? `Could not create the PDF: ${caught.message}` : "Could not create the PDF.");
    }
  };

  const emailShiftPdf = async (shift: Shift) => {
    setEmailBusy(true);
    setError("");
    setNotice("");
    try {
      const bytes = await createBalancingReportPdf(balancingPdfReport(shift, data?.familyMembers ?? []));
      const response = await adminFetch("/api/admin/hospitality-sales/email-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftId: shift.id, pdfBase64: toBase64(bytes) }),
      });
      const result = await response.json() as { error?: string; recipientCount?: number };
      if (!response.ok) throw new Error(result.error ?? "Could not email the report.");
      setNotice(`Balancing sheet emailed to ${result.recipientCount ?? 0} active administrators.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not email the report.");
    } finally {
      setEmailBusy(false);
    }
  };

  const renderOpenShift = () => (
    <section className="admin-card" style={{ display: "grid", gap: 14 }}>
      <div>
        <h2>Open a shift</h2>
        <p>Morning: 06:00–14:00. Evening: 14:00 until closing (usually around 22:00).</p>
      </div>
      <label>Opening cash in drawer (MWK)
        <input type="number" min="0" step="1" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} />
      </label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <button type="button" className="admin-btn admin-btn-primary" disabled={!canWrite || busy || openedShiftCodes.has("morning")} onClick={() => void openNewShift("morning")}>Open morning shift</button>
        <button type="button" className="admin-btn admin-btn-primary" disabled={!canWrite || busy || openedShiftCodes.has("evening")} onClick={() => void openNewShift("evening")}>Open evening shift</button>
      </div>
      {openedShiftCodes.size === 2 && <small>Both shifts for this business date have already been opened.</small>}
    </section>
  );

  const renderShiftPicker = () => (
    <div className="hospitality-shift-picker" style={{ display: "flex", flexWrap: "wrap", gap: 8 }} aria-label="Shifts for this date">
      {(data?.shifts ?? []).map((shift) => (
        <button
          type="button"
          key={shift.id}
          className={`admin-btn ${selectedShiftId === shift.id ? "admin-btn-primary" : ""}`}
          onClick={() => {
            setSelectedShiftId(shift.id);
            setCloseForm({
              countedCash: shift.countedCash === null ? "" : String(shift.countedCash),
              mraReceiptTotal: shift.mraReceiptTotal === null ? "" : String(shift.mraReceiptTotal),
              cashBookReceiptTotal: shift.cashBookReceiptTotal === null ? "" : String(shift.cashBookReceiptTotal),
              note: shift.note ?? "",
            });
            setSummaryForm({
              foodSales: shift.summary ? String(shift.summary.foodSales) : "",
              cashAtHandTotal: shift.summary ? String(shift.summary.foodCash + shift.summary.barCash) : "",
              foodCash: shift.summary ? String(shift.summary.foodCash) : "",
              cashSalesReceiptTotal: shift.summary ? String(shift.summary.cashSalesReceiptTotal) : "",
            });
            setCashlessRows(shift.summary?.cashlessEntries.length
              ? shift.summary.cashlessEntries.map((entry) => ({
                department: entry.department,
                method: entry.method as CashlessDraft["method"],
                amount: String(entry.amount),
                methodLabel: entry.methodLabel ?? "",
              }))
              : [emptyCashless()]);
          }}
        >
          {shift.shiftCode === "morning" ? "Morning · 06:00–14:00" : "Evening · 14:00–close"} · {shift.status}
        </button>
      ))}
    </div>
  );

  const renderTotals = (shift: Shift) => (
    <div className="admin-dashboard-categories" aria-label="Shift totals">
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><Wallet size={15} /><div><strong>Food sales</strong><small>Shift total</small></div></div><strong>{money(shift.totals.foodSales)}</strong></div>
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><Wallet size={15} /><div><strong>Bar sales</strong><small>Shift total</small></div></div><strong>{money(shift.totals.barSales)}</strong></div>
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><Wallet size={15} /><div><strong>Food cash</strong><small>Cash tendered</small></div></div><strong>{money(shift.totals.foodCash)}</strong></div>
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><Wallet size={15} /><div><strong>Bar cash</strong><small>Cash tendered</small></div></div><strong>{money(shift.totals.barCash)}</strong></div>
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><Wallet size={15} /><div><strong>Cashless</strong><small>All methods</small></div></div><strong>{money(shift.totals.cashlessExpected)}</strong></div>
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><CheckCircle2 size={15} /><div><strong>Receipts</strong><small>Cash and cashless</small></div></div><strong>{money(shift.totals.receipts)}</strong></div>
      <div className="admin-stat-category"><div className="admin-stat-category-heading"><ShieldCheck size={15} /><div><strong>Approved expenses</strong><small>Pending excluded</small></div></div><strong>{money(shift.totals.totalExpenses)}</strong></div>
    </div>
  );

  const renderShiftSummary = () => {
    if (!openShift) return <p>Open a shift before entering end-of-shift totals.</p>;
    const totalCashless = cashlessRows.reduce((total, row) => total + (row.method === "cash" ? 0 : Number(row.amount) || 0), 0);
    const cashAtHandTotal = Number(summaryForm.cashAtHandTotal || 0);
    const foodCash = Number(summaryForm.foodCash || 0);
    const barCash = Math.max(0, cashAtHandTotal - foodCash);
    const barCashless = sumCashless(cashlessRows, "bar");
    const barExpenses = openShift.expenses
      .filter((expense) => expense.department === "bar" && ["approved", "emergency"].includes(expense.status))
      .reduce((total, expense) => total + expense.amount, 0);
    const unpaidBar = openShift.sales
      .filter((sale) => sale.kind === "credit")
      .reduce((total, sale) => total + sale.balanceByDepartment.bar, 0);
    const barSales = hospitalityBarSalesTotal(barCash, barCashless, barExpenses, unpaidBar);
    return (
      <form className="admin-card" style={{ display: "grid", gap: 14 }} onSubmit={(event) => void saveShiftSummary(event)}>
        <div>
          <h2>Enter the shift totals</h2>
          <p>Enter Food sales from the kitchen and total Food/Bar cash. Allocate Food cash first; Bar cash and Bar sales calculate automatically. Record only current Food, Bar, or accommodation payments here. Older-bill collections are tracked separately under Unpaid accounts and are excluded from today&apos;s sales.</p>
        </div>
        <div className="hospitality-summary-fields">
          {([
            ["foodSales", "Food sales total"],
            ["cashAtHandTotal", "Total Food + Bar cash at hand"],
            ["foodCash", "Food cash from this shift"],
            ["cashSalesReceiptTotal", "Total cash sales receipts"],
          ] as const).map(([field, label]) => (
            <label key={field}>{label} (MWK)
              <input required type="number" min="0" step="1" value={summaryForm[field]} onChange={(event) => setSummaryForm((current) => ({ ...current, [field]: event.target.value }))} />
            </label>
          ))}
        </div>
        <p className="hospitality-summary-calculation">Bar cash: {money(barCash)} · Bar sales: {money(barSales)} (Bar cash + Bar cashless + approved Bar expenses + unpaid Bar balances)</p>
        <div style={{ display: "grid", gap: 9 }}>
          <div>
            <h3 style={{ marginBottom: 4 }}>Cashless received</h3>
            <p style={{ marginTop: 0 }}>Classify current receipts as Food, Bar, or accommodation. Accommodation is reported as a receipt but excluded from Food/Bar sales. Add old-bill payments under Unpaid accounts, not here.</p>
          </div>
          {cashlessRows.map((row, index) => (
            <div className="hospitality-cashless-row" key={index}>
              <label>Department<select value={row.department} onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, department: event.target.value as CashlessDepartment, method: event.target.value === "accommodation" ? entry.method : entry.method === "cash" ? "airtel_money" : entry.method } : entry))}><option value="food">Food</option><option value="bar">Bar</option><option value="accommodation">Accommodation</option></select></label>
              <label>Payment method<select value={row.method} onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, method: event.target.value as Method, methodLabel: "" } : entry))}>{METHODS.filter((method) => method.value !== "cash" || row.department === "accommodation").map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}</select></label>
              {row.method === "other" && <label>Method name<input required={Boolean(row.amount.trim())} value={row.methodLabel} onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, methodLabel: event.target.value } : entry))} /></label>}
              <label>Amount (MWK)<input type="number" min="1" step="1" value={row.amount} onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, amount: event.target.value } : entry))} /></label>
              {cashlessRows.length > 1 && <button type="button" className="admin-btn" aria-label="Remove cashless row" onClick={() => setCashlessRows((current) => current.filter((_, rowIndex) => rowIndex !== index))}>Remove</button>}
            </div>
          ))}
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="admin-btn" onClick={() => setCashlessRows((current) => [...current, emptyCashless()])}><Plus size={14} /> Add cashless total</button>
            <strong>Cashless total: {money(totalCashless)}</strong>
          </div>
        </div>
        {selectedShift?.summary && <small>Last saved by {selectedShift.summary.updatedByLabel} at {new Date(selectedShift.summary.updatedAt).toLocaleString("en-GB", { timeZone: "Africa/Blantyre" })}.</small>}
        <button className="admin-btn admin-btn-primary" disabled={!canWrite || busy} type="submit">{busy ? "Saving…" : selectedShift?.summary ? "Update shift totals" : "Save shift totals"}</button>
      </form>
    );
  };

  const renderSaleForm = (fixedFamily = false) => (
    <form className="admin-card" style={{ display: "grid", gap: 14 }} onSubmit={(event) => void recordSale(event)}>
      <div>
        <h2>{fixedFamily ? "Record family use" : "Record an unpaid customer bill"}</h2>
        <p>{fixedFamily ? "Choose a registered member and list each food or bar item they used. This entry is tied to the selected business date and open shift, then appears in the monthly report." : "Use this only when a customer leaves without paying. Routine paid sales belong in the shift totals above."}</p>
      </div>
      {fixedFamily ? (
        <label>Family member
          <select required value={familyMemberId} onChange={(event) => setFamilyMemberId(event.target.value)}>
            <option value="">Choose a registered family member</option>
            {(data?.familyMembers ?? []).filter((member) => member.isActive).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
        </label>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <label>Customer name<input required minLength={2} value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label>
          <label>Contact number<input required minLength={6} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} /></label>
        </div>
      )}
      <div style={{ display: "grid", gap: 10 }}>
        {items.map((item, index) => (
          <div key={index} className="hospitality-ledger-form-row">
            <label>Category<select value={item.department} onChange={(event) => setItems((current) => current.map((row, i) => i === index ? { ...row, department: event.target.value as ItemDraft["department"] } : row))}><option value="food">Food</option><option value="bar">Bar</option></select></label>
            <label>Item<input required maxLength={160} value={item.itemName} onChange={(event) => setItems((current) => current.map((row, i) => i === index ? { ...row, itemName: event.target.value } : row))} /></label>
            <label>Qty<input required type="number" min="1" step="1" value={item.quantity} onChange={(event) => setItems((current) => current.map((row, i) => i === index ? { ...row, quantity: event.target.value } : row))} /></label>
            <label>Unit price<input required type="number" min="0" step="1" value={item.unitPrice} onChange={(event) => setItems((current) => current.map((row, i) => i === index ? { ...row, unitPrice: event.target.value } : row))} /></label>
            {items.length > 1 && <button type="button" className="admin-btn" aria-label="Remove item" onClick={() => setItems((current) => current.filter((_, i) => i !== index))}>Remove</button>}
          </div>
        ))}
        <button type="button" className="admin-btn" onClick={() => setItems((current) => [...current, emptyItem()])}><Plus size={14} /> Add item</button>
      </div>
      <label>Note (optional)<input value={saleNote} onChange={(event) => setSaleNote(event.target.value)} /></label>
      <div><strong>{fixedFamily ? "Family-use value" : "Unpaid bill value"}: {money(saleTotal)}</strong></div>
      <button className="admin-btn admin-btn-primary" disabled={!canWrite || busy || !openShift || saleTotal < 1} type="submit">{busy ? "Saving…" : fixedFamily ? "Record family use" : "Record unpaid bill"}</button>
    </form>
  );

  const renderSaleTable = (sales: Sale[]) => (
    sales.length === 0 ? <p>No sale entries for this shift yet.</p> : (
      <div className="hospitality-ledger-table-wrap">
        <table className="hospitality-ledger-table">
          <thead><tr><th>Reference</th><th>Type</th><th>Items</th><th>Customer / family</th><th>Value</th><th>Collected</th><th>Method(s)</th><th>Recorded by</th></tr></thead>
          <tbody>{sales.map((sale) => (
            <tr key={sale.id}>
              <td>{sale.reference}</td>
              <td>{sale.kind === "credit" ? sale.balanceDue > 0 ? sale.amountPaid > 0 ? "Partially paid · credit" : "Not paid" : "Paid · credit cleared" : sale.kind === "family" ? "Family use" : "Paid"}</td>
              <td>{sale.items.map((item) => `${item.quantity} × ${item.itemName} (${item.department})`).join(", ")}</td>
              <td>{sale.kind === "family" ? data?.familyMembers.find((member) => member.id === sale.familyMemberId)?.name ?? "Family member" : sale.customerName ?? "Walk-in"}</td>
              <td>{money(sale.total)}</td>
              <td>{money(sale.amountPaid)}{sale.balanceDue > 0 ? ` · due ${money(sale.balanceDue)}` : ""}</td>
              <td>{sale.payments.map((payment) => `${payment.department} · ${methodLabel(payment.method)} ${money(payment.amount)}`).join(", ") || "—"}</td>
              <td>{sale.createdByLabel}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    )
  );

  const renderOverview = () => (
    <>
      {(() => {
        const shifts = data?.shifts ?? [];
        const grossSales = dayTotals.food + dayTotals.bar;
        const cashReceived = shifts.reduce((total, shift) => total + shift.totals.cashReceived, 0);
        const cashlessReceived = shifts.reduce((total, shift) => total + shift.totals.cashlessExpected, 0);
        const collectionTotal = cashReceived + cashlessReceived;
        const foodShare = grossSales > 0 ? dayTotals.food / grossSales : 0;
        const circumference = 2 * Math.PI * 48;
        const shiftMaximum = Math.max(1, ...shifts.map((shift) => shift.totals.foodSales + shift.totals.barSales));
        const cashShare = collectionTotal > 0 ? cashReceived / collectionTotal : 0;
        const overviewMetrics = [
          { label: "Food sales", value: dayTotals.food, detail: "Recorded for this business date", icon: <Utensils size={17} />, tone: "food" },
          { label: "Bar sales", value: dayTotals.bar, detail: "Recorded for this business date", icon: <Beer size={17} />, tone: "bar" },
          { label: "Receipts collected", value: dayTotals.receipts, detail: "Cash and cashless received", icon: <CheckCircle2 size={17} />, tone: "receipts" },
          { label: "Approved expenses", value: dayTotals.expenses, detail: "Approved and emergency expenses", icon: <ShieldCheck size={17} />, tone: "expenses" },
        ];
        return (
          <>
            <section className="hospitality-overview-metrics" aria-label="Daily hospitality totals">
              {overviewMetrics.map((metric) => (
                <article className={`hospitality-overview-metric is-${metric.tone}`} key={metric.label}>
                  <div className="hospitality-overview-metric-heading">
                    <span aria-hidden="true">{metric.icon}</span>
                    <small>{metric.label}</small>
                  </div>
                  <strong>{money(metric.value)}</strong>
                  <p>{metric.detail}</p>
                </article>
              ))}
            </section>
            <section className="hospitality-overview-charts" aria-label="Daily sales charts">
              <article className="hospitality-overview-chart hospitality-sales-mix">
                <div className="hospitality-overview-chart-heading">
                  <div><span className="hospitality-chart-eyebrow">DAILY BREAKDOWN</span><h2>Sales mix</h2></div>
                  <span className="hospitality-chart-total">{money(grossSales)}</span>
                </div>
                {grossSales > 0 ? (
                  <div className="hospitality-mix-content" role="img" aria-label={`Sales mix: food ${money(dayTotals.food)}, ${Math.round(foodShare * 100)} percent; bar ${money(dayTotals.bar)}, ${Math.round((1 - foodShare) * 100)} percent.`}>
                    <div className="hospitality-mix-donut">
                      <svg viewBox="0 0 120 120" aria-hidden="true">
                        <circle cx="60" cy="60" r="48" fill="none" stroke="#edf0eb" strokeWidth="13" />
                        <circle cx="60" cy="60" r="48" fill="none" stroke="#d98b35" strokeWidth="13" strokeDasharray={`${circumference * foodShare} ${circumference}`} transform="rotate(-90 60 60)" />
                        <circle cx="60" cy="60" r="48" fill="none" stroke="#39745b" strokeWidth="13" strokeDasharray={`${circumference * (1 - foodShare)} ${circumference}`} strokeDashoffset={-circumference * foodShare} transform="rotate(-90 60 60)" />
                      </svg>
                      <div><small>Gross sales</small><strong>{Math.round(foodShare * 100)}% food</strong></div>
                    </div>
                    <div className="hospitality-mix-legend">
                      <div><span className="hospitality-chart-swatch is-food" /><span><strong>Food</strong><small>{Math.round(foodShare * 100)}% of sales</small></span><b>{money(dayTotals.food)}</b></div>
                      <div><span className="hospitality-chart-swatch is-bar" /><span><strong>Bar</strong><small>{Math.round((1 - foodShare) * 100)}% of sales</small></span><b>{money(dayTotals.bar)}</b></div>
                    </div>
                  </div>
                ) : <p className="hospitality-chart-empty">Sales breakdown will appear here when shift totals are entered.</p>}
              </article>
              <article className="hospitality-overview-chart hospitality-shift-chart">
                <div className="hospitality-overview-chart-heading">
                  <div><span className="hospitality-chart-eyebrow">SHIFT COMPARISON</span><h2>Sales by shift</h2></div>
                  <div className="hospitality-chart-legend">
                    <span><i className="is-food" />Food</span><span><i className="is-bar" />Bar</span>
                  </div>
                </div>
                {shifts.length ? (
                  <div className="hospitality-shift-chart-rows" role="img" aria-label={`Sales by shift. ${shifts.map((shift) => `${shift.shiftCode} shift: food ${money(shift.totals.foodSales)}, bar ${money(shift.totals.barSales)}`).join(". ")}`}>
                    {shifts.map((shift) => {
                      const foodWidth = shift.totals.foodSales / shiftMaximum * 100;
                      const barWidth = shift.totals.barSales / shiftMaximum * 100;
                      return (
                        <div className="hospitality-shift-chart-row" key={shift.id}>
                          <div className="hospitality-shift-chart-label">
                            <strong>{shift.shiftCode === "morning" ? "Morning" : "Evening"}</strong>
                            <small>{shift.shiftCode === "morning" ? "06:00–14:00" : "14:00–close"}</small>
                          </div>
                          <div className="hospitality-shift-chart-bars" aria-hidden="true">
                            <span className="is-food" style={{ width: `${foodWidth}%` }} />
                            <span className="is-bar" style={{ width: `${barWidth}%` }} />
                          </div>
                          <strong className="hospitality-shift-chart-total">{money(shift.totals.foodSales + shift.totals.barSales)}</strong>
                        </div>
                      );
                    })}
                    <div className="hospitality-shift-chart-axis"><span>MWK 0</span><span>{money(shiftMaximum)} max</span></div>
                  </div>
                ) : <p className="hospitality-chart-empty">Open a shift to start comparing daily sales.</p>}
              </article>
              <article className="hospitality-overview-chart hospitality-collection-chart">
                <div className="hospitality-overview-chart-heading">
                  <div><span className="hospitality-chart-eyebrow">PAYMENT CHANNELS</span><h2>Receipts mix</h2></div>
                  <span className="hospitality-chart-total">{money(collectionTotal)}</span>
                </div>
                {collectionTotal > 0 ? (
                  <div className="hospitality-collection-breakdown" role="img" aria-label={`Receipts mix: cash ${money(cashReceived)}, cashless ${money(cashlessReceived)}.`}>
                    <div className="hospitality-collection-track" aria-hidden="true">
                      <span className="is-cash" style={{ width: `${cashShare * 100}%` }} />
                      <span className="is-cashless" style={{ width: `${(1 - cashShare) * 100}%` }} />
                    </div>
                    <div className="hospitality-collection-legend">
                      <span><i className="is-cash" /><Banknote size={15} />Cash <strong>{money(cashReceived)}</strong></span>
                      <span><i className="is-cashless" /><CreditCard size={15} />Cashless <strong>{money(cashlessReceived)}</strong></span>
                    </div>
                  </div>
                ) : <p className="hospitality-chart-empty">Payment channel breakdown will appear when receipts are recorded.</p>}
              </article>
            </section>
          </>
        );
      })()}
      <section className="admin-card hospitality-shift-performance">
        <div className="hospitality-shift-performance-heading">
          <div><span className="hospitality-chart-eyebrow">OPERATIONS</span><h2>Shift performance</h2><p>Food and bar are separate from room invoices. Credit and family use are charges, not cash received.</p></div>
        </div>
        {data?.shifts.length ? data.shifts.map((shift) => (
          <article className="hospitality-shift-performance-card" key={shift.id}>
            <div className="hospitality-shift-performance-title">
              <div><strong>{shift.shiftCode === "morning" ? "Morning shift" : "Evening shift"}</strong><small>{shift.shiftCode === "morning" ? "06:00–14:00" : "14:00 until close"}</small></div>
              <span className={`hospitality-shift-status ${shift.status === "open" ? "is-open" : "is-closed"}`}>{shift.status === "open" ? "In progress" : "Closed"}</span>
            </div>
            <div className="hospitality-shift-performance-metrics">
              <div><span>Food</span><strong>{money(shift.totals.foodSales)}</strong></div>
              <div><span>Bar</span><strong>{money(shift.totals.barSales)}</strong></div>
              <div><span>Receipts</span><strong>{money(shift.totals.receipts)}</strong></div>
              <div><span>Expenses</span><strong>{money(shift.totals.totalExpenses)}</strong></div>
            </div>
            <button type="button" className="admin-btn" onClick={() => { setSelectedShiftId(shift.id); setCloseForm({ countedCash: shift.countedCash === null ? "" : String(shift.countedCash), mraReceiptTotal: shift.mraReceiptTotal === null ? "" : String(shift.mraReceiptTotal), cashBookReceiptTotal: shift.cashBookReceiptTotal === null ? "" : String(shift.cashBookReceiptTotal), note: shift.note ?? "" }); }}>View shift detail <span aria-hidden="true">→</span></button>
          </article>
        )) : <p>No shifts have been opened for this date.</p>}
      </section>
      {data && data.shifts.length < 2 && canWrite && renderOpenShift()}
    </>
  );

  const renderExpenses = () => (
    <>
      {renderShiftPicker()}
      {openShift && canWrite ? (
        <form className="admin-card" style={{ display: "grid", gap: 12 }} onSubmit={(event) => void addExpense(event)}>
          <h2>Record a shift expense</h2>
          <label>Description / purpose<input required minLength={3} value={expenseForm.description} onChange={(event) => setExpenseForm((current) => ({ ...current, description: event.target.value }))} /></label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <label>Amount (MWK)<input required type="number" min="1" step="1" value={expenseForm.amount} onChange={(event) => setExpenseForm((current) => ({ ...current, amount: event.target.value }))} /></label>
            <label>Department<select value={expenseForm.department} onChange={(event) => setExpenseForm((current) => ({ ...current, department: event.target.value as Expense["department"] }))}><option value="food">Food</option><option value="bar">Bar</option><option value="general">General</option></select></label>
            <label>Paid from<select value={expenseForm.method} onChange={(event) => setExpenseForm((current) => ({ ...current, method: event.target.value as Method }))}>{METHODS.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}</select></label>
            <label>Paid to (optional)<input value={expenseForm.paidTo} onChange={(event) => setExpenseForm((current) => ({ ...current, paidTo: event.target.value }))} /></label>
            <label>Staff responsible<input value={expenseForm.spentByLabel} placeholder="Defaults to your account" onChange={(event) => setExpenseForm((current) => ({ ...current, spentByLabel: event.target.value }))} /></label>
          </div>
          {canManage && <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={expenseForm.approvalRequired} onChange={(event) => setExpenseForm((current) => ({ ...current, approvalRequired: event.target.checked }))} />Send this expense for a second manager approval</label>}
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={expenseForm.emergency} onChange={(event) => setExpenseForm((current) => ({ ...current, emergency: event.target.checked }))} />Urgent expense made before approval</label>
          {expenseForm.emergency && <label>Why could approval not be obtained first?<input required value={expenseForm.emergencyReason} onChange={(event) => setExpenseForm((current) => ({ ...current, emergencyReason: event.target.value }))} /></label>}
          <button className="admin-btn admin-btn-primary" disabled={busy} type="submit">Record expense</button>
          <small>Pending expenses do not reduce the expected cash balance. Any pending approval must be reviewed before the shift can close.</small>
        </form>
      ) : <p>Open a shift before recording a new expense.</p>}
      {(data?.shifts ?? []).map((shift) => (
        <section className="admin-card" key={shift.id} style={{ display: "grid", gap: 10 }}>
          <h2>{shift.shiftCode === "morning" ? "Morning" : "Evening"} shift expenses</h2>
          {shift.expenses.length === 0 ? <p>No expense entries.</p> : shift.expenses.map((expense) => (
            <article key={expense.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", borderBottom: "1px solid var(--admin-border, #ddd)", paddingBlock: 8 }}>
              <div><strong>{expense.description}</strong><div>{money(expense.amount)} · {expense.department} · {methodLabel(expense.method)} · {expense.status}</div><small>Paid to {expense.paidTo ?? "—"} · carried out by {expense.spentByLabel ?? expense.requestedByLabel} · recorded by {expense.requestedByLabel}</small>{expense.emergencyReason && <small>Emergency reason: {expense.emergencyReason}</small>}</div>
              {canManage && expense.status === "pending" && <div style={{ display: "flex", gap: 8 }}><button type="button" className="admin-btn admin-btn-primary" disabled={busy} onClick={() => void reviewExpense(expense, "approved")}>Approve</button><button type="button" className="admin-btn" disabled={busy} onClick={() => void reviewExpense(expense, "rejected")}>Reject</button></div>}
            </article>
          ))}
        </section>
      ))}
    </>
  );

  const renderUnpaid = () => (
    <>
    {renderShiftPicker()}
    {openShift && canWrite && renderSaleForm(false)}
    <section className="admin-card" style={{ display: "grid", gap: 12 }}>
      <h2>Unpaid customer balances · contact shown</h2>
      <p>Old-bill collections are attached to the original sale and counted as receipts in the shift when the payment arrives.</p>
      {(data?.unpaidSales ?? []).length === 0 ? <p>No unpaid customer food or bar bills are recorded.</p> : data?.unpaidSales.map((sale) => (
        <article key={sale.id} style={{ display: "grid", gap: 8, borderBottom: "1px solid var(--admin-border, #ddd)", paddingBlock: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <strong>{sale.customerName} · {sale.customerPhone}</strong>
            <strong>Due {money(sale.balanceDue)}</strong>
          </div>
          <small>{sale.reference} · bill date {sale.createdAt.slice(0, 10)} · bill {money(sale.total)} · collected {money(sale.amountPaid)}</small>
          <small>{sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", ")}</small>
          {openShift && canWrite && (
            <form className="hospitality-ledger-form-row" onSubmit={(event) => void collectOldBill(event, sale)}>
              {(() => {
                const draft = repayments[sale.id] ?? emptyPayment();
                return <>
                  <label>Department<select value={draft.department} onChange={(event) => setRepayments((current) => ({ ...current, [sale.id]: { ...draft, department: event.target.value as PaymentDraft["department"] } }))}>{(["food", "bar"] as const).filter((department) => sale.balanceByDepartment[department] > 0).map((department) => <option key={department} value={department}>{department} · due {money(sale.balanceByDepartment[department])}</option>)}</select></label>
                  <label>Payment method<select value={draft.method} onChange={(event) => setRepayments((current) => ({ ...current, [sale.id]: { ...draft, method: event.target.value as Method } }))}>{METHODS.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}</select></label>
                  <label>Amount<input required type="number" min="1" max={sale.balanceByDepartment[draft.department]} step="1" value={draft.amount} onChange={(event) => setRepayments((current) => ({ ...current, [sale.id]: { ...draft, amount: event.target.value } }))} /></label>
                  {draft.method === "other" ? <label>Method name<input required value={draft.methodLabel} onChange={(event) => setRepayments((current) => ({ ...current, [sale.id]: { ...draft, methodLabel: event.target.value } }))} /></label> : <label>Reference / code<input value={draft.reference} onChange={(event) => setRepayments((current) => ({ ...current, [sale.id]: { ...draft, reference: event.target.value } }))} /></label>}
                  <button className="admin-btn admin-btn-primary" disabled={busy} type="submit">Record payment</button>
                </>;
              })()}
            </form>
          )}
        </article>
      ))}
    </section>
    </>
  );

  const renderFamily = () => (
    <>
      {renderShiftPicker()}
      {canManage && (
        <form className="admin-card" style={{ display: "grid", gap: 12 }} onSubmit={(event) => void addFamilyMember(event)}>
          <h2>Register a family member</h2>
          <p>Keep this record for future family-use entries. Removing someone from the active register will not erase their purchase history.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
            <label>Name<input required minLength={2} value={familyForm.name} onChange={(event) => setFamilyForm((current) => ({ ...current, name: event.target.value }))} /></label>
            <label>Contact (optional)<input value={familyForm.phone} onChange={(event) => setFamilyForm((current) => ({ ...current, phone: event.target.value }))} /></label>
            <label>Note (optional)<input value={familyForm.note} onChange={(event) => setFamilyForm((current) => ({ ...current, note: event.target.value }))} /></label>
          </div>
          <button className="admin-btn admin-btn-primary" disabled={busy} type="submit">Add family member</button>
        </form>
      )}
      <section className="admin-card" style={{ display: "grid", gap: 10 }}>
        <h2>Registered family members</h2>
        <p>Family members stay on the register until a manager removes them. Their past purchases remain available in monthly reports.</p>
        {(data?.familyMembers ?? []).length ? (
          <ul className="family-member-list">
            {data?.familyMembers.map((member) => (
              <li key={member.id} className={member.isActive ? "" : "is-inactive"}>
                <div className="family-member-details">
                  <strong>{member.name}</strong>
                  <small>{[member.phone, member.note].filter(Boolean).join(" · ") || "No contact details or note"}</small>
                </div>
                <div className="family-member-actions">
                  <span className={`family-member-status ${member.isActive ? "is-active" : "is-inactive"}`}>{member.isActive ? "Active" : "Removed"}</span>
                  {canManage && (
                    <button type="button" className="admin-btn" disabled={busy} onClick={() => void updateFamilyMemberStatus(member)}>
                      {member.isActive ? "Remove from register" : "Restore"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : <p>No family members are registered yet.</p>}
      </section>
      {openShift && canWrite && (data?.familyMembers.some((member) => member.isActive) ?? false)
        ? renderSaleForm(true)
        : <p>Open a shift and register family members before entering family use.</p>}
      <section className="admin-card" style={{ display: "grid", gap: 12 }}>
        <div className="family-month-heading">
          <div>
            <h2>Monthly family-use report</h2>
            <p>Itemized food and bar purchases are recorded against the date and shift when they were used.</p>
          </div>
          <label>Report month<input type="month" value={month} onChange={(event) => setMonth(event.target.value || today().slice(0, 7))} /></label>
        </div>
        {familyMonthlyTotals.length > 0 && (
          <div>
            <h3>Totals by family member</h3>
            <div className="hospitality-ledger-table-wrap">
              <table className="hospitality-ledger-table">
                <thead><tr><th>Family member</th><th>Recorded occasions</th><th>Monthly value</th></tr></thead>
                <tbody>{familyMonthlyTotals.map((row) => (
                  <tr key={row.memberId}><td>{row.name}</td><td>{row.count}</td><td>{money(row.amount)}</td></tr>
                ))}</tbody>
                <tfoot><tr><th colSpan={2}>Family-use total · {formatBusinessMonth(month)}</th><th>{money(familyMonthlyTotals.reduce((sum, row) => sum + row.amount, 0))}</th></tr></tfoot>
              </table>
            </div>
          </div>
        )}
        {data?.familyReport.length ? (
          <div>
            <h3>Itemized history</h3>
            <div className="hospitality-ledger-table-wrap">
              <table className="hospitality-ledger-table">
                <thead><tr><th>Date</th><th>Shift</th><th>Time</th><th>Family member</th><th>Items used</th><th>Value</th><th>Recorded by</th></tr></thead>
                <tbody>{data.familyReport.map((sale) => (
                  <tr key={sale.id}>
                    <td>{formatBusinessDate(sale.businessDate)}</td>
                    <td>{sale.shiftCode === "morning" ? "Morning" : "Evening"}</td>
                    <td>{formatBusinessTime(sale.createdAt)}</td>
                    <td>{data.familyMembers.find((member) => member.id === sale.familyMemberId)?.name ?? "Family member"}</td>
                    <td>{sale.items.map((item) => `${item.quantity} × ${item.itemName} · ${money(item.amount)}`).join("; ")}</td>
                    <td>{money(sale.total)}</td>
                    <td>{sale.createdByLabel}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        ) : (
          <p>No family-use purchases recorded for {formatBusinessMonth(month)}. New purchases will appear here automatically.</p>
        )}
      </section>
      {(data?.shifts ?? []).map((shift) => (
        <section className="admin-card" key={shift.id} style={{ display: "grid", gap: 10 }}>
          <h2>{shift.shiftCode === "morning" ? "Morning" : "Evening"} family-use log</h2>
          {renderSaleTable(shift.sales.filter((sale) => sale.kind === "family"))}
        </section>
      ))}
    </>
  );

  const [archiveReportId, setArchiveReportId] = useState("");
  const renderArchive = () => {
    const shifts = data?.shifts ?? [];
    const recordedDays = shifts.reduce((byDate, shift) => {
      const current = byDate.get(shift.businessDate) ?? { date: shift.businessDate, food: 0, bar: 0, receipts: 0 };
      current.food += shift.totals.foodSales;
      current.bar += shift.totals.barSales;
      current.receipts += shift.totals.receipts;
      byDate.set(shift.businessDate, current);
      return byDate;
    }, new Map<string, { date: string; food: number; bar: number; receipts: number }>());
    const daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    const days = Array.from({ length: daysInMonth }, (_, index) => {
      const date = `${month}-${String(index + 1).padStart(2, "0")}`;
      return recordedDays.get(date) ?? { date, food: 0, bar: 0, receipts: 0 };
    });
    const totals = shifts.reduce((result, shift) => ({
      food: result.food + shift.totals.foodSales,
      bar: result.bar + shift.totals.barSales,
      receipts: result.receipts + shift.totals.receipts,
      expenses: result.expenses + shift.totals.totalExpenses,
      closed: result.closed + Number(shift.status === "closed"),
    }), { food: 0, bar: 0, receipts: 0, expenses: 0, closed: 0 });
    const gross = totals.food + totals.bar;
    const maxDaySales = Math.max(1, ...days.map((day) => day.food + day.bar));
    const points = days.map((day, index) => {
      const x = days.length < 2 ? 325 : 34 + index * 582 / (days.length - 1);
      const y = 142 - (day.food + day.bar) / maxDaySales * 112;
      return { ...day, x, y };
    });
    const chartLine = points.map((point) => `${point.x},${point.y}`).join(" ");
    const archiveMetrics = [
      { label: "Gross sales", value: gross, tone: "food" },
      { label: "Receipts collected", value: totals.receipts, tone: "receipts" },
      { label: "Expenses", value: totals.expenses, tone: "expenses" },
      { label: "Shifts closed", value: totals.closed, tone: "bar", count: true },
    ];
    return (
      <>
      <section className="hospitality-archive-summary" aria-label={`${formatBusinessMonth(month)} report summary`}>
        <div className="hospitality-archive-heading"><span className="hospitality-chart-eyebrow">MONTHLY PERFORMANCE</span><h2>{formatBusinessMonth(month)} at a glance</h2><p>Saved shift totals and receipt activity for the selected month.</p></div>
        <div className="hospitality-overview-metrics hospitality-archive-metrics">
          {archiveMetrics.map((metric) => (
            <article className={`hospitality-overview-metric is-${metric.tone}`} key={metric.label}>
              <div className="hospitality-overview-metric-heading"><small>{metric.label}</small></div>
              <strong>{metric.count ? `${metric.value} / ${shifts.length}` : money(metric.value)}</strong>
              <p>{metric.count ? "Closed shifts / total shifts" : metric.label === "Gross sales" ? `${money(totals.food)} food · ${money(totals.bar)} bar` : "For the selected month"}</p>
            </article>
          ))}
        </div>
        <article className="hospitality-overview-chart hospitality-month-trend">
          <div className="hospitality-overview-chart-heading"><div><span className="hospitality-chart-eyebrow">DAILY SALES TREND</span><h2>Gross sales by day</h2></div><span className="hospitality-chart-total">{days.length} {days.length === 1 ? "day" : "days"}</span></div>
          {recordedDays.size ? (
            <div className="hospitality-month-trend-chart">
              <svg viewBox="0 0 650 178" role="img" aria-label={`Daily gross sales trend for ${formatBusinessMonth(month)}. ${days.map((day) => `${formatBusinessDate(day.date)}: ${money(day.food + day.bar)}`).join("; ")}`} preserveAspectRatio="none">
                {[30, 86, 142].map((y) => <line key={y} x1="30" x2="620" y1={y} y2={y} className="hospitality-trend-gridline" />)}
                {points.length > 1 && <polyline points={chartLine} className="hospitality-trend-line" />}
                {points.map((point) => <g key={point.date}><title>{formatBusinessDate(point.date)} · {money(point.food + point.bar)} (Food {money(point.food)}, Bar {money(point.bar)})</title><circle cx={point.x} cy={point.y} r={points.length > 15 ? 2.5 : 4} className="hospitality-trend-point" /></g>)}
                <text x="30" y="168">{days[0].date.slice(-2)}</text>
                {days.length > 2 && <text x="325" y="168">{days[Math.floor(days.length / 2)].date.slice(-2)}</text>}
                {days.length > 1 && <text x="620" y="168" textAnchor="end">{days[days.length - 1].date.slice(-2)}</text>}
              </svg>
            </div>
          ) : <p className="hospitality-chart-empty">No shift totals are saved for this month yet. Select another month or enter shift totals to build the trend.</p>}
        </article>
      </section>
      <section className="admin-card" style={{ display: "grid", gap: 12 }}>
        <div>
          <h2>Saved shift reports</h2>
          <p>Reports are stored by business date and shift. Choose a month, then open a saved sheet; demo examples are never included in this archive.</p>
        </div>
        {shifts.length ? (
          <div className="hospitality-ledger-table-wrap">
            <table className="hospitality-ledger-table">
              <thead><tr><th>Business date</th><th>Shift</th><th>Status</th><th>Food + bar sales</th><th>Receipts</th><th>Cash variance</th><th>Report</th></tr></thead>
              <tbody>{shifts.map((shift) => (
                <tr key={shift.id}>
                  <td>{formatBusinessDate(shift.businessDate)}</td>
                  <td>{shift.shiftCode === "morning" ? "Morning · 06:00–14:00" : "Evening · 14:00–close"}</td>
                  <td>{shift.status === "closed" ? "Closed" : "In progress"}</td>
                  <td>{money(shift.totals.grossSales)}</td>
                  <td>{money(shift.totals.receipts)}</td>
                  <td>{shift.totals.cashVariance === null ? "Not counted" : money(shift.totals.cashVariance)}</td>
                  <td><button type="button" className="admin-btn" onClick={() => { setSelectedShiftId(shift.id); setArchiveReportId(shift.id); setDemoPreview(false); }}>Open sheet</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p>No saved shifts for {month}. Choose another month or open a shift.</p>}
      </section>
      {archiveReportId && selectedShift?.id === archiveReportId && renderBalancingReport()}
    </>
    );
  };

  const renderCloseout = () => {
    if (!selectedShift) {
      return (
        <>
          {canWrite && data && data.shifts.length < 2 && renderOpenShift()}
          {renderShiftPicker()}
          <p>Open a shift before preparing a closeout.</p>
        </>
      );
    }

    const countedCash = selectedShift.countedCash;
    const cashVariance = selectedShift.totals.cashVariance;
    const cashExpenses = selectedShift.expenses
      .filter((expense) => ["approved", "emergency"].includes(expense.status) && expense.method === "cash")
      .reduce((sum, expense) => sum + expense.amount, 0);
    const cashlessTotal = selectedShift.totals.cashlessEntries.reduce((sum, entry) => sum + entry.amount, 0);
    const mraDifference = selectedShift.mraReceiptTotal === null || selectedShift.cashBookReceiptTotal === null
      ? "Not declared"
      : money(selectedShift.mraReceiptTotal - selectedShift.cashBookReceiptTotal);
    const varianceLabel = cashVariance === null
      ? "Pending count"
      : cashVariance < 0
        ? `Short ${money(Math.abs(cashVariance))}`
        : cashVariance > 0
          ? `Over ${money(cashVariance)}`
          : "Balanced";
    const metric = (label: string, value: string, detail: string, tone?: "primary" | "negative" | "warning" | "balanced") => (
      <article className={`closeout-metric-card${tone ? ` is-${tone}` : ""}`} key={label}>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </article>
    );

    return (
      <>
        {canWrite && data && data.shifts.length < 2 && renderOpenShift()}
        {renderShiftPicker()}
        <section className="admin-card closeout-card">
          <header className="closeout-page-heading">
            <div>
              <span className="closeout-eyebrow">SHIFT RECONCILIATION</span>
              <h2>{selectedShift.shiftCode === "morning" ? "Morning" : "Evening"} shift closeout</h2>
              <p>{selectedShift.status === "open" ? "Review the recorded totals, count the drawer, then complete the receipt checks." : "Review the saved count, receipt checks, and handover details."}</p>
            </div>
            <span className={`closeout-status ${selectedShift.status}`}>{selectedShift.status === "open" ? "In progress" : "Closed"}</span>
          </header>

          <section className="closeout-block">
            <div className="closeout-block-heading">
              <h3>Sales totals</h3>
              <p>Food, bar, and payment totals recorded for this shift.</p>
            </div>
            {renderTotals(selectedShift)}
          </section>

          <section className="closeout-block">
            <div className="closeout-block-heading">
              <h3>Cash in the drawer</h3>
              <p>Expected cash = opening float + cash received − approved cash expenses.</p>
            </div>
            <div className="closeout-metric-grid">
              {metric("Opening cash", money(selectedShift.openingCash), "Float entered when the shift opened")}
              {metric("Cash received", money(selectedShift.totals.cashReceived), "Cash from this shift's sales")}
              {metric("Cash expenses", money(cashExpenses), "Approved or emergency expenses paid in cash")}
              {metric("Expected cash", money(selectedShift.totals.expectedCash), "Calculated amount that should be in the drawer", "primary")}
              {metric("Counted cash", countedCash === null ? "Not counted" : money(countedCash), "Physical amount entered at close")}
              {metric("Cash difference", varianceLabel, "Counted cash compared with expected cash", cashVariance === null ? undefined : cashVariance < 0 ? "negative" : cashVariance > 0 ? "warning" : "balanced")}
            </div>
          </section>

          <section className="closeout-block">
            <div className="closeout-block-heading">
              <h3>Other reconciliation checks</h3>
              <p>These figures help explain cashless receipts, pending approvals, and receipt-book differences.</p>
            </div>
            <div className="closeout-metric-grid">
              {metric("Cashless receipts", money(selectedShift.totals.cashlessExpected), "Total recorded across payment methods")}
              {metric("Pending expense approvals", money(selectedShift.totals.pendingExpenses), selectedShift.totals.pendingExpenses > 0 ? "Must be reviewed before this shift can close" : "No pending expenses")}
              {metric("MRA less cashbook", mraDifference, selectedShift.mraReceiptTotal === null || selectedShift.cashBookReceiptTotal === null ? "Enter both receipt totals below to compare" : "Difference between the two declared totals")}
            </div>
          </section>

          <section className="closeout-cashless-panel">
            <header className="closeout-block-heading">
              <h3>Cashless receipts by method</h3>
              <p>Breakdown of cashless amounts saved in the shift totals.</p>
            </header>
            {selectedShift.totals.cashlessEntries.length ? (
              <div className="hospitality-ledger-table-wrap">
                <table className="hospitality-ledger-table">
                  <thead><tr><th>Department</th><th>Payment method</th><th>Amount</th></tr></thead>
                  <tbody>{selectedShift.totals.cashlessEntries.map((entry, index) => <tr key={`${entry.department}-${entry.method}-${index}`}><td>{entry.department}</td><td>{entry.method === "other" ? entry.methodLabel : methodLabel(entry.method)}</td><td>{money(entry.amount)}</td></tr>)}</tbody>
                  <tfoot><tr><th colSpan={2}>Cashless total</th><th>{money(cashlessTotal)}</th></tr></tfoot>
                </table>
              </div>
            ) : (
              <div className="closeout-empty-state">
                <strong>No cashless totals saved for this shift</strong>
                <p>If there were no cashless payments, no action is needed. Otherwise, enter their payment-method totals under Shift Register before closing.</p>
              </div>
            )}
          </section>

          {selectedShift.status === "open" && canWrite ? (
            <form className="closeout-final-form" onSubmit={(event) => void closeShift(event)}>
              <div className="closeout-block-heading">
                <h3>Enter final counts and close</h3>
                <p>Count the cash physically in the drawer. Then enter the MRA and cashbook receipt totals from this shift.</p>
              </div>
              <div className="closeout-final-fields">
                <label>Cash counted in drawer (MWK)<input required type="number" min="0" step="1" value={closeForm.countedCash} onChange={(event) => setCloseForm((current) => ({ ...current, countedCash: event.target.value }))} /></label>
                <label>MRA receipt total (MWK)<input type="number" min="0" step="1" value={closeForm.mraReceiptTotal} onChange={(event) => setCloseForm((current) => ({ ...current, mraReceiptTotal: event.target.value }))} /></label>
                <label>Cashbook receipt total (MWK)<input type="number" min="0" step="1" value={closeForm.cashBookReceiptTotal} onChange={(event) => setCloseForm((current) => ({ ...current, cashBookReceiptTotal: event.target.value }))} /></label>
              </div>
              <label>Close notes / handover details<input value={closeForm.note} onChange={(event) => setCloseForm((current) => ({ ...current, note: event.target.value }))} /></label>
              {!selectedShift.summary && <p className="closeout-validation-message" role="alert">Save the food, bar, cash, and cashless shift totals from Shift Register before closing.</p>}
              {selectedShift.totals.pendingExpenses > 0 && <p className="closeout-validation-message" role="alert">Review or reject the pending expenses before closing this shift.</p>}
              <button className="admin-btn admin-btn-primary closeout-submit" disabled={busy || selectedShift.totals.pendingExpenses > 0 || !selectedShift.summary} type="submit">Close shift and save reconciliation</button>
            </form>
          ) : (
            <section className="closeout-closed-details">
              <h3>Saved closeout details</h3>
              <div><span>MRA receipts</span><strong>{selectedShift.mraReceiptTotal === null ? "Not recorded" : money(selectedShift.mraReceiptTotal)}</strong></div>
              <div><span>Cashbook receipts</span><strong>{selectedShift.cashBookReceiptTotal === null ? "Not recorded" : money(selectedShift.cashBookReceiptTotal)}</strong></div>
              <div><span>Closed by</span><strong>{selectedShift.closedByLabel ?? "—"}</strong></div>
              <div><span>Closed at</span><strong>{selectedShift.closedAt ? new Date(selectedShift.closedAt).toLocaleString("en-GB", { timeZone: "Africa/Blantyre" }) : "—"}</strong></div>
            </section>
          )}
        </section>
      </>
    );
  };

  const renderManualBalancingReport = (shift: Shift) => {
    const report = balancingPdfReport(shift, data?.familyMembers ?? []);
    const unpaid = shift.sales.filter((sale) => sale.kind === "credit" && sale.balanceDue > 0);
    const familyUse = shift.sales.filter((sale) => sale.kind === "family");
    const previousBalancePayments = shift.payments.filter((payment) => !shift.sales.some((sale) => sale.id === payment.saleId));
    const expectedSales = shift.totals.receipts - shift.totals.oldBalanceCollected + report.unpaidDue + shift.totals.familyCharges;
    return (
      <>
        <div className="hospitality-balancing-toolbar">
          <div><h2>Shift balancing sheet</h2><p>Saved shift totals and exception records. Routine paid sales are not itemized.</p></div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="admin-btn" onClick={() => setDemoPreview(true)}>View example data</button>
            <button type="button" className="admin-btn" onClick={() => void downloadShiftPdf(shift)}><Download size={15} /> Download PDF</button>
            {canEmailReports && <button type="button" className="admin-btn admin-btn-primary" disabled={emailBusy} onClick={() => void emailShiftPdf(shift)}>{emailBusy ? <Loader2 size={15} className="spin" /> : <Mail size={15} />} Email administrators</button>}
          </div>
        </div>
        <aside className="hospitality-balancing-guide"><strong>How the totals work</strong><span>Sales explained = shift receipts (excluding old-bill collections) + unpaid customer balances + family use. Expected drawer cash = opening float + cash received − approved cash expenses. Negative cash variance means short; positive means over.</span></aside>
        <article className="hospitality-balancing-sheet" id="hospitality-balancing-sheet">
          <header className="hospitality-balancing-header">
            <Image src="/images/sunrise-logo.svg" alt="Sunrise Motel logo" width={58} height={58} />
            <div><span>Sunrise Motel · Food &amp; Bar</span><h2>Shift balancing sheet</h2><p>{shift.businessDate} · {report.shiftLabel}</p></div>
            <strong className={`hospitality-balancing-status ${shift.status}`}>{shift.status === "closed" ? "CLOSED" : "IN PROGRESS"}</strong>
          </header>
          <section className="hospitality-balancing-facts">
            <div><small>Business date</small><strong>{shift.businessDate}</strong></div>
            <div><small>Opened by</small><strong>{shift.openedByLabel}</strong></div>
            <div><small>Closed by</small><strong>{shift.closedByLabel ?? "Not closed"}</strong></div>
            <div><small>Summary saved by</small><strong>{shift.summary?.updatedByLabel ?? "Legacy shift"}</strong></div>
          </section>
          <section className="hospitality-balancing-section">
            <h3>End-of-shift totals and reconciliation</h3>
            <table className="hospitality-balancing-table"><tbody>
              <tr><th>Food sales</th><td>{money(shift.totals.foodSales)}</td><th>Bar sales</th><td>{money(shift.totals.barSales)}</td></tr>
              <tr className="total"><th>Gross sales</th><td colSpan={3}>{money(shift.totals.grossSales)}</td></tr>
              <tr><th>Food cash (current sales)</th><td>{money(shift.summary?.foodCash ?? shift.totals.foodCash)}</td><th>Bar cash (current sales)</th><td>{money(shift.summary?.barCash ?? shift.totals.barCash)}</td></tr>
              <tr><th>Food cashless (current sales)</th><td>{money(shift.summary ? shift.totals.cashlessEntries.filter((entry) => entry.department === "food").reduce((sum, entry) => sum + entry.amount, 0) : shift.totals.foodCashless)}</td><th>Bar cashless (current sales)</th><td>{money(shift.summary ? shift.totals.cashlessEntries.filter((entry) => entry.department === "bar").reduce((sum, entry) => sum + entry.amount, 0) : shift.totals.barCashless)}</td></tr>
              <tr><th>Cash sales receipt total</th><td>{shift.totals.cashSalesReceiptTotal === null ? "Not entered" : money(shift.totals.cashSalesReceiptTotal)}</td><th>Receipt total − food/bar cash</th><td>{shift.totals.cashSalesReceiptVariance === null ? "—" : money(shift.totals.cashSalesReceiptVariance)}</td></tr>
              <tr className="total"><th>All shift receipts</th><td colSpan={3}>{money(shift.totals.receipts)}</td></tr>
              <tr><th>Family use</th><td>{money(shift.totals.familyCharges)}</td><th>Unpaid customer balances</th><td>{money(report.unpaidDue)}</td></tr>
              <tr><th>Old-bill collections</th><td>{money(shift.totals.oldBalanceCollected)}</td><th>Sales explained</th><td>{money(expectedSales)}</td></tr>
              <tr className="total"><th>Unexplained difference</th><td colSpan={3}>{report.salesDifference < 0 ? `Over by ${money(Math.abs(report.salesDifference))}` : report.salesDifference > 0 ? `Short by ${money(report.salesDifference)}` : "Balanced"}</td></tr>
            </tbody></table>
          </section>
          <section className="hospitality-balancing-section">
            <h3>Cashless by department and method</h3>
            {report.cashlessEntries.length ? <table className="hospitality-balancing-table">
              <thead><tr><th>Department</th><th>Payment method</th><th>Amount</th></tr></thead>
              <tbody>{report.cashlessEntries.map((entry, index) => <tr key={`${entry.department}-${entry.method}-${index}`}><td>{entry.department}</td><td>{entry.method}</td><td>{money(entry.amount)}</td></tr>)}</tbody>
              <tfoot><tr className="total"><th colSpan={2}>Cashless total</th><td>{money(shift.totals.cashlessExpected)}</td></tr></tfoot>
            </table> : <p className="hospitality-balancing-empty">No cashless entries recorded.</p>}
            {previousBalancePayments.length > 0 && <p className="hospitality-balancing-empty">Previous-bill collections are included in receipts and identified separately above, not added to current sales.</p>}
          </section>
          <section className="hospitality-balancing-section">
            <h3>Cash drawer check</h3>
            <div className="hospitality-balancing-cash-reconciliation">
              <div><small>Opening float</small><strong>{money(shift.openingCash)}</strong></div><span>+</span>
              <div><small>Cash received</small><strong>{money(shift.totals.cashReceived)}</strong></div><span>−</span>
              <div><small>Approved cash expenses</small><strong>{money(report.cashExpenses)}</strong></div><span>=</span>
              <div><small>Expected cash</small><strong>{money(shift.totals.expectedCash)}</strong></div>
              <div className="variance"><small>Counted: {shift.countedCash === null ? "Not counted" : money(shift.countedCash)}</small><strong>{shift.totals.cashVariance === null ? "Pending count" : shift.totals.cashVariance < 0 ? `Short ${money(Math.abs(shift.totals.cashVariance))}` : shift.totals.cashVariance > 0 ? `Over ${money(shift.totals.cashVariance)}` : "Balanced"}</strong></div>
            </div>
          </section>
          <section className="hospitality-balancing-section hospitality-balancing-columns">
            <div><h3>Expenses and approvals</h3>{shift.expenses.length ? <table className="hospitality-balancing-table">
              <thead><tr><th>Purpose</th><th>Department</th><th>Amount</th><th>Status</th><th>Paid to / staff</th></tr></thead>
              <tbody>{shift.expenses.map((expense) => <tr key={expense.id}><td>{expense.description}</td><td>{expense.department}</td><td>{money(expense.amount)}</td><td>{expense.status}</td><td>{[expense.paidTo, expense.spentByLabel ?? expense.requestedByLabel].filter(Boolean).join(" · ")}</td></tr>)}</tbody>
              <tfoot><tr className="total"><th colSpan={2}>Approved / emergency</th><td>{money(shift.totals.totalExpenses)}</td><td colSpan={2}>Pending: {money(shift.totals.pendingExpenses)}</td></tr></tfoot>
            </table> : <p className="hospitality-balancing-empty">No expenses recorded.</p>}</div>
            <div><h3>Unpaid customer accounts</h3>{unpaid.length ? <table className="hospitality-balancing-table">
              <thead><tr><th>Customer / contact</th><th>Items</th><th>Bill</th><th>Paid</th><th>Due</th></tr></thead>
              <tbody>{unpaid.map((sale) => <tr key={sale.id}><td>{sale.customerName ?? "Customer"}<br />{sale.customerPhone ?? "No contact"}</td><td>{sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", ")}</td><td>{money(sale.total)}</td><td>{money(sale.amountPaid)}</td><td>{money(sale.balanceDue)}</td></tr>)}</tbody>
              <tfoot><tr className="total"><th colSpan={4}>Unpaid total</th><td>{money(report.unpaidDue)}</td></tr></tfoot>
            </table> : <p className="hospitality-balancing-empty">No unpaid bills recorded for this shift.</p>}</div>
          </section>
          <section className="hospitality-balancing-section"><h3>Family use (recorded, not collected)</h3>{familyUse.length ? <table className="hospitality-balancing-table">
            <thead><tr><th>Family member</th><th>Items</th><th>Value</th></tr></thead>
            <tbody>{familyUse.map((sale) => <tr key={sale.id}><td>{data?.familyMembers.find((member) => member.id === sale.familyMemberId)?.name ?? "Family member"}</td><td>{sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", ")}</td><td>{money(sale.total)}</td></tr>)}</tbody>
          </table> : <p className="hospitality-balancing-empty">No family-use items recorded.</p>}</section>
          <section className="hospitality-balancing-section hospitality-balancing-cashbook">
            <h3>Receipt books and notes</h3>
            <div><span>MRA receipt total</span><strong>{shift.mraReceiptTotal === null ? "Not recorded" : money(shift.mraReceiptTotal)}</strong></div>
            <div><span>Cashbook receipt total</span><strong>{shift.cashBookReceiptTotal === null ? "Not recorded" : money(shift.cashBookReceiptTotal)}</strong></div>
            <div><span>MRA less cashbook</span><strong>{shift.mraReceiptTotal === null || shift.cashBookReceiptTotal === null ? "Not available" : money(shift.mraReceiptTotal - shift.cashBookReceiptTotal)}</strong></div>
            {shift.note && <p>Handover note: {shift.note}</p>}
          </section>
          <footer className="hospitality-balancing-signatures"><div><span>Staff responsible</span><strong>{shift.dutyStaffLabel || "Not recorded"}</strong><i>Signature: __________________________</i></div><div><span>Manager / reviewer</span><strong>&nbsp;</strong><i>Signature: __________________________</i></div><small>Generated from saved shift totals and itemized credit/family exceptions.</small></footer>
        </article>
      </>
    );
  };

  const renderDemoBalancingReport = () => (
    <>
      <div className="hospitality-balancing-toolbar">
        <div><h2>Example balancing sheet</h2><p>These example figures are illustrative only and are not saved as business records.</p></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="admin-btn" onClick={() => setDemoPreview(false)}>Back to saved report</button>
          <button type="button" className="admin-btn admin-btn-primary" onClick={() => void downloadShiftPdf()}><Download size={15} /> Download example PDF</button>
        </div>
      </div>
      <aside className="hospitality-balancing-demo-banner"><strong>DEMO DATA · NOT SAVED</strong><span>Training example only. It is not in the archive and cannot be emailed.</span></aside>
      <article className="hospitality-balancing-sheet" id="hospitality-balancing-sheet">
        <header className="hospitality-balancing-header"><Image src="/images/sunrise-logo.svg" alt="Sunrise Motel logo" width={58} height={58} /><div><span>Sunrise Motel · Food &amp; Bar</span><h2>Example shift balancing sheet</h2><p>{DEMO_PDF_REPORT.date} · {DEMO_PDF_REPORT.shiftLabel}</p></div><strong className="hospitality-balancing-status closed">DEMO</strong></header>
        <section className="hospitality-balancing-facts"><div><small>Food sales</small><strong>{money(DEMO_PDF_REPORT.foodSales)}</strong></div><div><small>Bar sales</small><strong>{money(DEMO_PDF_REPORT.barSales)}</strong></div><div><small>Gross sales</small><strong>{money(DEMO_PDF_REPORT.grossSales)}</strong></div><div><small>Sales check</small><strong>Balanced</strong></div></section>
        <section className="hospitality-balancing-section"><h3>Cashless by department and method</h3><table className="hospitality-balancing-table">
          <thead><tr><th>Department</th><th>Payment method</th><th>Amount</th></tr></thead>
          <tbody>{DEMO_PDF_REPORT.cashlessEntries.map((entry, index) => <tr key={`${entry.department}-${entry.method}-${index}`}><td>{entry.department}</td><td>{entry.method}</td><td>{money(entry.amount)}</td></tr>)}</tbody>
          <tfoot><tr className="total"><th colSpan={2}>Cashless total</th><td>{money(DEMO_PDF_REPORT.cashlessTotal)}</td></tr></tfoot>
        </table><table className="hospitality-balancing-table"><tbody>
          <tr><th>Food cash</th><td>{money(DEMO_PDF_REPORT.foodCash)}</td><th>Bar cash</th><td>{money(DEMO_PDF_REPORT.barCash)}</td></tr>
          <tr><th>All receipts</th><td>{money(DEMO_PDF_REPORT.receipts)}</td><th>Family use</th><td>{money(DEMO_PDF_REPORT.familyCharges)}</td></tr>
          <tr><th>Unpaid balance</th><td>{money(DEMO_PDF_REPORT.unpaidDue)}</td><th>Sales difference</th><td>{money(DEMO_PDF_REPORT.salesDifference)}</td></tr>
        </tbody></table></section>
        <section className="hospitality-balancing-section"><h3>Drawer cash check</h3><table className="hospitality-balancing-table"><tbody>
          <tr><th>Opening float</th><td>{money(DEMO_PDF_REPORT.openingCash)}</td><th>Cash received</th><td>{money(DEMO_PDF_REPORT.cashReceived)}</td></tr>
          <tr><th>Cash expenses</th><td>{money(DEMO_PDF_REPORT.cashExpenses)}</td><th>Expected cash</th><td>{money(DEMO_PDF_REPORT.expectedCash)}</td></tr>
          <tr><th>Counted cash</th><td>{money(DEMO_PDF_REPORT.countedCash ?? 0)}</td><th>Variance</th><td>Short {money(Math.abs(DEMO_PDF_REPORT.cashVariance ?? 0))}</td></tr>
        </tbody></table></section>
        <section className="hospitality-balancing-section hospitality-balancing-columns"><div><h3>Example expenses</h3><ul>{DEMO_PDF_REPORT.expenses.map((expense) => <li key={expense.description}>{expense.description} · {money(expense.amount)} · {expense.status}</li>)}</ul></div><div><h3>Example unpaid customer</h3><ul>{DEMO_PDF_REPORT.unpaid.map((row) => <li key={row.name}>{row.name} · {row.phone} · {row.items} · due {money(row.amount)}</li>)}</ul></div></section>
        <section className="hospitality-balancing-section"><h3>Family use</h3><p>{DEMO_PDF_REPORT.familyUse.map((row) => `${row.name}: ${row.items} · ${money(row.amount)}`).join("; ")}</p></section>
        <section className="hospitality-balancing-section hospitality-balancing-cashbook"><h3>Receipt books</h3><div><span>MRA receipts</span><strong>{money(DEMO_PDF_REPORT.mraReceiptTotal ?? 0)}</strong></div><div><span>Cashbook receipts</span><strong>{money(DEMO_PDF_REPORT.cashBookReceiptTotal ?? 0)}</strong></div><div><span>Difference</span><strong>{money((DEMO_PDF_REPORT.mraReceiptTotal ?? 0) - (DEMO_PDF_REPORT.cashBookReceiptTotal ?? 0))}</strong></div></section>
      </article>
    </>
  );

  const renderBalancingReport = () => {
    if (demoPreview) return renderDemoBalancingReport();
    if (selectedShift?.summary) return renderManualBalancingReport(selectedShift);
    if (!selectedShift) {
      return (
        <section className="admin-card">
          <h2>No shift to report yet</h2>
          <p>Choose a date with an open or closed shift. Shift sales are entered from the Shift register.</p>
        </section>
      );
    }

    const approvedExpenses = selectedShift.expenses.filter((expense) => ["approved", "emergency"].includes(expense.status));
    const cashExpenses = approvedExpenses
      .filter((expense) => expense.method === "cash")
      .reduce((sum, expense) => sum + expense.amount, 0);
    const declaredCashless = selectedShift.status === "closed"
      ? selectedShift.declarations
        .filter((entry) => !["food_cash", "bar_cash"].includes(entry.method))
        .reduce((sum, entry) => sum + entry.declaredAmount, 0)
      : null;
    const expectedCashless = selectedShift.totals.cashlessExpected;
    const cashlessVariance = declaredCashless === null ? null : declaredCashless - expectedCashless;
    const familySales = selectedShift.sales.filter((sale) => sale.kind === "family");
    const unpaidSales = selectedShift.sales.filter((sale) => sale.kind === "credit" && sale.balanceDue > 0);
    const formatDate = new Date(`${selectedShift.businessDate}T12:00:00`).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "long",
      year: "numeric",
      timeZone: "Africa/Blantyre",
    });
    const formatTime = (value: string) => new Date(value).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Africa/Blantyre",
    });

    return (
      <>
        <div className="hospitality-balancing-toolbar">
          <div>
            <h2>Prepare the shift balancing sheet</h2>
            <p>Select the date and shift above. Compare recorded figures with the cash drawer, cashbook, and MRA receipts, then print or save as PDF.</p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="admin-btn" onClick={() => setDemoPreview(true)}>View example data</button>
            <button type="button" className="admin-btn admin-btn-primary" onClick={() => window.print()}>
              <Printer size={15} /> Print / Save PDF
            </button>
          </div>
        </div>
        <aside className="hospitality-balancing-guide">
          <strong>How to read this sheet</strong>
          <span>Expected cash = opening float + cash received − approved cash expenses. A negative variance is a shortage; a positive variance is an overage. Family use and unpaid customer balances are listed separately because they are not cash in the drawer.</span>
        </aside>
        {renderShiftPicker()}
        <article className="hospitality-balancing-sheet" id="hospitality-balancing-sheet">
          <header className="hospitality-balancing-header">
            <Image src="/images/sunrise-logo.svg" alt="Sunrise Motel logo" width={58} height={58} />
            <div>
              <span>Sunrise Motel · Food &amp; Bar</span>
              <h2>Shift balancing sheet</h2>
              <p>{formatDate} · {selectedShift.shiftCode === "morning" ? "Morning shift · 06:00–14:00" : "Evening shift · 14:00–close"}</p>
            </div>
            <strong className={`hospitality-balancing-status ${selectedShift.status}`}>
              {selectedShift.status === "closed" ? "CLOSED" : "IN PROGRESS"}
            </strong>
          </header>

          <section className="hospitality-balancing-facts">
            <div><small>Business date</small><strong>{selectedShift.businessDate}</strong></div>
            <div><small>Opened by</small><strong>{selectedShift.openedByLabel}</strong></div>
            <div><small>Closed by</small><strong>{selectedShift.closedByLabel ?? "Not closed"}</strong></div>
            <div><small>Close time</small><strong>{selectedShift.closedAt ? new Date(selectedShift.closedAt).toLocaleString("en-GB", { timeZone: "Africa/Blantyre" }) : "Not closed"}</strong></div>
          </section>

          <section className="hospitality-balancing-section">
            <h3>Sales summary</h3>
            <table className="hospitality-balancing-table">
              <tbody>
                <tr><th>Food sales</th><td>{money(selectedShift.totals.foodSales)}</td><th>Bar sales</th><td>{money(selectedShift.totals.barSales)}</td></tr>
                <tr className="total"><th>Gross sales</th><td colSpan={3}>{money(selectedShift.totals.grossSales)}</td></tr>
                <tr><th>Less: family use</th><td>{money(selectedShift.totals.familyCharges)}</td><th>Customer sales after family use</th><td>{money(selectedShift.totals.grossSales - selectedShift.totals.familyCharges)}</td></tr>
                <tr><th>Credit sales recorded</th><td>{money(selectedShift.totals.creditSales)}</td><th>Outstanding from these sales</th><td>{money(unpaidSales.reduce((sum, sale) => sum + sale.balanceDue, 0))}</td></tr>
              </tbody>
            </table>
          </section>

          <section className="hospitality-balancing-section">
            <h3>Cash and cashless receipts</h3>
            <table className="hospitality-balancing-table">
              <thead><tr><th>Receipt category / payment method</th><th>Recorded amount</th><th>Declared at close</th><th>Difference</th></tr></thead>
              <tbody>
                <tr><td>Food cash</td><td>{money(selectedShift.totals.foodCash)}</td><td>{selectedShift.status === "closed" ? money(selectedShift.totals.declaredByMethod.food_cash ?? 0) : "Pending close"}</td><td>{selectedShift.status === "closed" ? money((selectedShift.totals.declaredByMethod.food_cash ?? 0) - selectedShift.totals.foodCash) : "—"}</td></tr>
                <tr><td>Bar cash</td><td>{money(selectedShift.totals.barCash)}</td><td>{selectedShift.status === "closed" ? money(selectedShift.totals.declaredByMethod.bar_cash ?? 0) : "Pending close"}</td><td>{selectedShift.status === "closed" ? money((selectedShift.totals.declaredByMethod.bar_cash ?? 0) - selectedShift.totals.barCash) : "—"}</td></tr>
                <tr className="total"><td>Total cash receipts</td><td>{money(selectedShift.totals.cashReceived)}</td><td>—</td><td>—</td></tr>
                <tr className="total"><td>Expected cash in drawer</td><td>{money(selectedShift.totals.expectedCash)}</td><td>{selectedShift.status === "closed" ? money(selectedShift.countedCash ?? 0) : "Pending count"}</td><td>{selectedShift.totals.cashVariance === null ? "Pending close" : money(selectedShift.totals.cashVariance)}</td></tr>
                {METHODS.filter((method) => method.value !== "cash").map((method) => {
                  const expected = selectedShift.totals.tenderTotals[method.value] ?? 0;
                  const declared = selectedShift.totals.declaredByMethod[method.value];
                  return (
                    <tr key={method.value}>
                      <td>{method.label}</td>
                      <td>{money(expected)}</td>
                      <td>{selectedShift.status === "closed" ? money(declared ?? 0) : "Pending close"}</td>
                      <td>{selectedShift.status === "closed" ? money((declared ?? 0) - expected) : "—"}</td>
                    </tr>
                  );
                })}
                <tr className="total"><td>Total cashless receipts</td><td>{money(expectedCashless)}</td><td>{declaredCashless === null ? "Pending close" : money(declaredCashless)}</td><td>{cashlessVariance === null ? "—" : money(cashlessVariance)}</td></tr>
              </tbody>
            </table>
            <div className="hospitality-balancing-cash-reconciliation">
              <div><small>Opening cash float</small><strong>{money(selectedShift.openingCash)}</strong></div>
              <span>+</span>
              <div><small>Cash received</small><strong>{money(selectedShift.totals.cashReceived)}</strong></div>
              <span>−</span>
              <div><small>Approved cash expenses</small><strong>{money(cashExpenses)}</strong></div>
              <span>=</span>
              <div><small>Expected cash in drawer</small><strong>{money(selectedShift.totals.expectedCash)}</strong></div>
              <div className="variance"><small>Cash variance (counted − expected)</small><strong>{selectedShift.totals.cashVariance === null ? "Not counted" : selectedShift.totals.cashVariance < 0 ? `Short ${money(Math.abs(selectedShift.totals.cashVariance))}` : selectedShift.totals.cashVariance > 0 ? `Over ${money(selectedShift.totals.cashVariance)}` : "Balanced"}</strong></div>
            </div>
          </section>

          <section className="hospitality-balancing-section hospitality-balancing-columns">
            <div>
              <h3>Expenses</h3>
              {selectedShift.expenses.length ? (
                <table className="hospitality-balancing-table">
                  <thead><tr><th>Description / purpose</th><th>Department</th><th>Amount</th><th>Status</th><th>Paid to / responsible staff</th></tr></thead>
                  <tbody>{selectedShift.expenses.map((expense) => (
                    <tr key={expense.id}>
                      <td>{expense.description}</td><td>{expense.department}</td><td>{money(expense.amount)}</td>
                      <td>{expense.status === "emergency" ? "Emergency · review" : expense.status}</td>
                      <td>{[expense.paidTo, expense.spentByLabel ?? expense.requestedByLabel].filter(Boolean).join(" · ")}</td>
                    </tr>
                  ))}</tbody>
                  <tfoot><tr className="total"><th colSpan={2}>Approved / emergency expenses</th><td>{money(selectedShift.totals.totalExpenses)}</td><td colSpan={2}>Pending: {money(selectedShift.totals.pendingExpenses)}</td></tr></tfoot>
                </table>
              ) : <p className="hospitality-balancing-empty">No expenses recorded for this shift.</p>}
            </div>
            <div>
              <h3>Unpaid customer accounts</h3>
              {unpaidSales.length ? (
                <table className="hospitality-balancing-table">
                  <thead><tr><th>Customer / contact</th><th>Items</th><th>Bill</th><th>Paid</th><th>Due</th></tr></thead>
                  <tbody>{unpaidSales.map((sale) => (
                    <tr key={sale.id}>
                      <td>{sale.customerName ?? "Customer"}{sale.customerPhone ? <><br />{sale.customerPhone}</> : ""}</td>
                      <td>{sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", ")}</td>
                      <td>{money(sale.total)}</td><td>{money(sale.amountPaid)}</td><td>{money(sale.balanceDue)}</td>
                    </tr>
                  ))}</tbody>
                  <tfoot><tr className="total"><th colSpan={4}>Total unpaid</th><td>{money(unpaidSales.reduce((sum, sale) => sum + sale.balanceDue, 0))}</td></tr></tfoot>
                </table>
              ) : <p className="hospitality-balancing-empty">No unpaid customer balances from sales in this shift.</p>}
            </div>
          </section>

          <section className="hospitality-balancing-section">
            <h3>Family use (recorded, not collected)</h3>
            {familySales.length ? (
              <table className="hospitality-balancing-table">
                <thead><tr><th>Family member</th><th>Items</th><th>Value</th><th>Recorded time</th></tr></thead>
                <tbody>{familySales.map((sale) => (
                  <tr key={sale.id}>
                    <td>{data?.familyMembers.find((member) => member.id === sale.familyMemberId)?.name ?? "Family member"}</td>
                    <td>{sale.items.map((item) => `${item.quantity} × ${item.itemName}`).join(", ")}</td>
                    <td>{money(sale.total)}</td><td>{formatTime(sale.createdAt)}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className="hospitality-balancing-empty">No family-use items recorded for this shift.</p>}
          </section>

          <section className="hospitality-balancing-section hospitality-balancing-cashbook">
            <h3>Receipt books and reconciliation</h3>
            <div><span>MRA receipt total</span><strong>{selectedShift.mraReceiptTotal === null ? "Not recorded" : money(selectedShift.mraReceiptTotal)}</strong></div>
            <div><span>Cashbook receipt total</span><strong>{selectedShift.cashBookReceiptTotal === null ? "Not recorded" : money(selectedShift.cashBookReceiptTotal)}</strong></div>
            <div><span>MRA less cashbook</span><strong>{selectedShift.mraReceiptTotal === null || selectedShift.cashBookReceiptTotal === null ? "Not available" : money(selectedShift.mraReceiptTotal - selectedShift.cashBookReceiptTotal)}</strong></div>
            {selectedShift.note && <p>Handover note: {selectedShift.note}</p>}
          </section>

          <footer className="hospitality-balancing-signatures">
            <div><span>Bartender / staff name</span><strong>{selectedShift.closedByLabel ?? selectedShift.openedByLabel}</strong><i>Signature: __________________________</i></div>
            <div><span>Manager / reviewer</span><strong>&nbsp;</strong><i>Signature: __________________________</i></div>
            <small>System-generated from the Sunrise Motel food and bar shift ledger. Cash variance = counted cash − expected cash.</small>
          </footer>
        </article>
      </>
    );
  };

  const renderShift = () => (
    <>
      {renderShiftPicker()}
      {canWrite && data && data.shifts.length < 2 && renderOpenShift()}
      {openShift ? (
        <>
          {renderShiftSummary()}
          {renderTotals(openShift)}
          <section className="admin-card" style={{ display: "grid", gap: 12 }}>
            <h2>Itemized exceptions</h2>
            <p>Only unpaid customer bills and family use are listed here; ordinary paid sales stay as shift totals.</p>
            {renderSaleTable(openShift.sales.filter((sale) => sale.kind !== "paid"))}
          </section>
        </>
      ) : selectedShift ? (
        <section className="admin-card" style={{ display: "grid", gap: 12 }}>
          <h2>This shift is closed</h2>
          {renderTotals(selectedShift)}
          {renderSaleTable(selectedShift.sales)}
        </section>
      ) : canWrite ? renderOpenShift() : <p>No shift has been opened for this date.</p>}
    </>
  );

  const renderDailyBalanceSheet = () => {
    if (!selectedShift) {
      return (
        <>
          {canWrite && data && data.shifts.length < 2 && renderOpenShift()}
          <p className="empty-state">Open a shift for this date to start its daily balance sheet.</p>
        </>
      );
    }

    const shift = selectedShift;
    const unpaid = shift.sales.filter((sale) => sale.kind === "credit" && sale.balanceDue > 0);
    const foodSales = openShift ? Number(summaryForm.foodSales || 0) : shift.totals.foodSales;
    const foodCash = openShift ? Number(summaryForm.foodCash || 0) : shift.totals.foodCash;
    const cashAtHandTotal = openShift ? Number(summaryForm.cashAtHandTotal || 0) : shift.totals.foodCash + shift.totals.barCash;
    const barCash = openShift ? Math.max(0, cashAtHandTotal - foodCash) : shift.totals.barCash;
    const currentCashlessRows = openShift ? cashlessRows : shift.summary?.cashlessEntries ?? [];
    const cashlessTotal = openShift
      ? currentCashlessRows.reduce((total, row) => total + (row.method === "cash" ? 0 : Number(row.amount) || 0), 0)
      : shift.totals.currentCashlessSales;
    const cashAtHand = foodCash + barCash;
    const accommodationTotal = currentCashlessRows.reduce((total, row) => total + (row.department === "accommodation" ? Number(row.amount) || 0 : 0), 0);
    const accommodationCash = currentCashlessRows.reduce((total, row) => total + (row.department === "accommodation" && row.method === "cash" ? Number(row.amount) || 0 : 0), 0);
    const barCashless = currentCashlessRows.reduce((total, row) => total + (row.department === "bar" && row.method !== "cash" ? Number(row.amount) || 0 : 0), 0);
    const familyTotal = shift.totals.familyCharges;
    const unpaidTotal = unpaid.reduce((total, sale) => total + sale.balanceDue, 0);
    const unpaidBarTotal = unpaid.reduce((total, sale) => total + sale.balanceByDepartment.bar, 0);
    const approvedExpenses = shift.expenses.filter((expense) => ["approved", "emergency"].includes(expense.status));
    const expenseTotal = approvedExpenses.reduce((total, expense) => total + expense.amount, 0);
    const barExpenseTotal = approvedExpenses.filter((expense) => expense.department === "bar")
      .reduce((total, expense) => total + expense.amount, 0);
    const barSales = openShift
      ? hospitalityBarSalesTotal(barCash, barCashless, barExpenseTotal, unpaidBarTotal)
      : shift.totals.barSales;
    const grossSales = foodSales + barSales;
    const previousBalancePayments = shift.payments.filter((payment) => !shift.sales.some((sale) => sale.id === payment.saleId));
    const previousCashCollected = previousBalancePayments
      .filter((payment) => payment.method === "cash")
      .reduce((total, payment) => total + payment.amount, 0);
    const previousBalanceCollected = previousBalancePayments.reduce((total, payment) => total + payment.amount, 0);
    const cashExpenses = approvedExpenses.filter((expense) => expense.method === "cash")
      .reduce((total, expense) => total + expense.amount, 0);
    const receiptTotal = openShift
      ? cashAtHand + cashlessTotal + accommodationCash + previousBalanceCollected
      : shift.totals.receipts;
    const expectedCash = openShift
      ? shift.openingCash + cashAtHand + accommodationCash + previousCashCollected - cashExpenses
      : shift.totals.expectedCash;
    const cashVariance = closeForm.countedCash === ""
      ? null
      : Number(closeForm.countedCash) - expectedCash;
    const cashVarianceLabel = cashVariance === null
      ? "Not declared"
      : cashVariance < 0
        ? `SHORT ${money(Math.abs(cashVariance))}`
        : cashVariance > 0
          ? `OVER ${money(cashVariance)}`
          : "BALANCED";
    return (
      <>
        {renderShiftPicker()}
        <div className="hospitality-balancing-toolbar">
          <div>
            <h2>Daily balance sheet</h2>
            <p>Enter figures directly in their rows. Totals update as you type; use the save buttons below the sheet to record them.</p>
          </div>
          <button type="button" className="admin-btn" onClick={() => window.print()}><Printer size={15} /> Print / Save PDF</button>
        </div>
        <aside className="hospitality-balancing-guide">
          <strong>Calculation guide</strong>
          <span>Enter total Food/Bar cash and allocate Food first; Bar cash is the remainder. Bar sales = Bar cash + Bar cashless sales + approved/emergency Bar expenses + unpaid Bar balances. Food sales are entered from the kitchen. Accommodation receipts and older-bill collections are shown separately and are not counted as today&apos;s Food/Bar sales.</span>
        </aside>
        <article className="hospitality-balancing-sheet daily-balance-sheet" id="hospitality-balancing-sheet">
          <header className="hospitality-balancing-header">
            <Image src="/images/sunrise-logo.svg" alt="Sunrise Motel logo" width={58} height={58} />
            <div><span>Sunrise Motel</span><h2>SUNRISE MOTEL DAILY SALES BALANCES</h2><p>{shift.businessDate} · {shift.shiftCode === "morning" ? "Morning" : "Evening"} shift</p></div>
            <strong className={`hospitality-balancing-status ${shift.status}`}>{shift.status === "closed" ? "CLOSED" : "IN PROGRESS"}</strong>
          </header>

          <table className="hospitality-balancing-table daily-balance-table">
            <colgroup><col style={{ width: "23%" }} /><col style={{ width: "14%" }} /><col style={{ width: "16%" }} /><col style={{ width: "15%" }} /><col style={{ width: "32%" }} /></colgroup>
            <tbody>
              <tr><th colSpan={2}>FOOD CASH AT HAND</th><td colSpan={3}>{canWrite && openShift ? <input aria-label="Food cash allocation" type="number" min="0" step="1" value={summaryForm.foodCash} onChange={(event) => setSummaryForm((current) => ({ ...current, foodCash: event.target.value }))} /> : money(foodCash)}</td></tr>
              <tr><th colSpan={2}>BAR CASH AT HAND (REMAINDER)</th><td colSpan={3}>{money(barCash)}</td></tr>
              <tr className="total"><th colSpan={2}>TOTAL FOOD + BAR CASH AT HAND</th><td colSpan={3}>{canWrite && openShift ? <input aria-label="Total Food and Bar cash at hand" type="number" min="0" step="1" value={summaryForm.cashAtHandTotal} onChange={(event) => setSummaryForm((current) => ({ ...current, cashAtHandTotal: event.target.value }))} /> : money(cashAtHand)}</td></tr>
              <tr className="daily-balance-spacer"><td colSpan={5} /></tr>
              <tr className="daily-balance-section"><th colSpan={5}>CASHLESS PAYMENTS</th></tr>
              {cashlessRows.map((row, index) => (
                <tr key={`sheet-cashless-${index}`}>
                  <td colSpan={2}>
                    {canWrite && openShift ? (
                      <div className="daily-balance-inline-cell">
                        <select
                          aria-label={`Cashless category ${index + 1}`}
                          value={row.department}
                          onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index
                            ? { ...entry, department: event.target.value as CashlessDepartment, method: event.target.value === "accommodation" ? entry.method : entry.method === "cash" ? "airtel_money" : entry.method }
                            : entry))}
                        >
                          <option value="food">Food</option>
                          <option value="bar">Bar</option>
                          <option value="accommodation">Accommodation</option>
                        </select>
                        <select
                          aria-label={`Cashless payment method ${index + 1}`}
                          value={row.method}
                          onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index
                            ? { ...entry, method: event.target.value as Method, methodLabel: "" }
                            : entry))}
                        >
                          {METHODS.filter((method) => method.value !== "cash" || row.department === "accommodation").map((method) => <option key={method.value} value={method.value}>{balanceSheetMethodLabel(method.value)}</option>)}
                        </select>
                        {row.method === "other" && (
                          <input
                            aria-label={`Cashless account or method name ${index + 1}`}
                            placeholder="Account / method name"
                            value={row.methodLabel}
                            onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, methodLabel: event.target.value } : entry))}
                          />
                        )}
                      </div>
                    ) : `${row.department.toLocaleUpperCase()} · ${row.method === "other" ? row.methodLabel || "OTHER PAYMENT" : balanceSheetMethodLabel(row.method)}`}
                  </td>
                  <td colSpan={3}>{canWrite && openShift ? (
                    <input
                      aria-label={`${row.method === "other" ? row.methodLabel || "Other payment" : methodLabel(row.method)} amount`}
                      type="number"
                      min="0"
                      step="1"
                      value={row.amount}
                      onChange={(event) => setCashlessRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, amount: event.target.value } : entry))}
                    />
                  ) : money(Number(row.amount) || 0)}</td>
                </tr>
              ))}
              {cashlessRows.length === 0 && (
                <tr><th colSpan={2}>CASHLESS PAYMENTS RECORDED</th><td colSpan={3}>{money(shift.totals.cashlessExpected)}</td></tr>
              )}
              {canWrite && openShift && (
                <tr className="daily-balance-entry-row">
                  <td colSpan={5}><button type="button" className="admin-btn" onClick={() => setCashlessRows((current) => [...current, emptyCashless()])}><Plus size={14} /> Add cashless row</button></td>
                </tr>
              )}
              <tr className="total"><th colSpan={2}>TOTAL CASHLESS RECEIVED</th><td colSpan={3}>{money(cashlessTotal)}</td></tr>
              <tr><th colSpan={2}>ACCOMMODATION RECEIPTS (EXCLUDED FROM FOOD/BAR SALES)</th><td colSpan={3}>{money(accommodationTotal)}</td></tr>
              <tr><th colSpan={2}>OLDER-BILL COLLECTIONS (EXCLUDED FROM TODAY&apos;S SALES)</th><td colSpan={3}>{money(shift.totals.oldBalanceCollected)}</td></tr>
              <tr className="daily-balance-spacer"><td colSpan={5} /></tr>
              <tr className="daily-balance-section"><th colSpan={5}>EXPENSES</th></tr>
              <tr className="daily-balance-columns"><th colSpan={2}>NAME</th><th>AMOUNT</th><th colSpan={2}>DESCRIPTION</th></tr>
              {shift.expenses.map((expense) => (
                <tr key={expense.id}>
                  <td colSpan={2}>{expense.paidTo ?? expense.spentByLabel ?? expense.requestedByLabel}</td>
                  <td>{money(expense.amount)}{expense.status === "pending" ? " · PENDING" : ""}</td>
                  <td colSpan={2}>{expense.description}</td>
                </tr>
              ))}
              {shift.expenses.length === 0 && <tr><td colSpan={5} className="daily-balance-empty">No expenses recorded.</td></tr>}
              {canWrite && openShift && (
                <tr className="daily-balance-entry-row">
                  <td colSpan={2}><input aria-label="Expense name or paid to" placeholder="Name / paid to" value={expenseForm.paidTo} onChange={(event) => setExpenseForm((current) => ({ ...current, paidTo: event.target.value }))} /></td>
                  <td><input aria-label="Expense amount in MWK" required type="number" min="1" step="1" placeholder="Amount" value={expenseForm.amount} onChange={(event) => setExpenseForm((current) => ({ ...current, amount: event.target.value }))} /></td>
                  <td colSpan={2}>
                    <div className="daily-balance-inline-cell">
                      <input aria-label="Expense description" required minLength={3} placeholder="Description" value={expenseForm.description} onChange={(event) => setExpenseForm((current) => ({ ...current, description: event.target.value }))} />
                      <button type="button" className="admin-btn" disabled={busy} onClick={() => void addExpense()}><Plus size={14} /> Add</button>
                    </div>
                  </td>
                </tr>
              )}
              <tr className="total"><th colSpan={2}>TOTAL EXPENSES</th><td colSpan={3}>{money(expenseTotal)}</td></tr>
              <tr className="daily-balance-spacer"><td colSpan={5} /></tr>
              <tr className="daily-balance-section"><th colSpan={5}>NOT PAID</th></tr>
              <tr className="daily-balance-columns"><th colSpan={2}>CUSTOMER NAME</th><th>AMOUNT</th><th colSpan={2}>NUMBER</th></tr>
              {unpaid.map((sale) => (
                <tr key={sale.id}>
                  <td colSpan={2}>{sale.customerName ?? "Customer"}</td>
                  <td>{money(sale.balanceDue)}</td>
                  <td colSpan={2}>{sale.customerPhone ?? "No number"}</td>
                </tr>
              ))}
              {unpaid.length === 0 && <tr><td colSpan={5} className="daily-balance-empty">No unpaid customer balances for this shift.</td></tr>}
              {canWrite && openShift && (
                <tr className="daily-balance-entry-row">
                  <td colSpan={2}>
                    <div className="daily-balance-inline-cell">
                      <input aria-label="Unpaid customer name" placeholder="Customer name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
                      <input aria-label="Unpaid item or description" placeholder="Item / description" value={items[0]?.itemName ?? ""} onChange={(event) => setItems((current) => current.map((item, index) => index === 0 ? { ...item, itemName: event.target.value } : item))} />
                      <select aria-label="Unpaid sale department" value={items[0]?.department ?? "food"} onChange={(event) => setItems((current) => current.map((item, index) => index === 0 ? { ...item, department: event.target.value as "food" | "bar" } : item))}><option value="food">Food</option><option value="bar">Bar</option></select>
                    </div>
                  </td>
                  <td><input aria-label="Unpaid amount in MWK" type="number" min="1" step="1" placeholder="Amount" value={items[0]?.unitPrice ?? ""} onChange={(event) => setItems((current) => current.map((item, index) => index === 0 ? { ...item, unitPrice: event.target.value } : item))} /></td>
                  <td colSpan={2}>
                    <div className="daily-balance-inline-cell">
                      <input aria-label="Unpaid customer number" placeholder="Customer number" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
                      <form onSubmit={(event) => void recordSale(event)}><button type="submit" className="admin-btn" disabled={busy}><Plus size={14} /> Add</button></form>
                    </div>
                  </td>
                </tr>
              )}
              <tr className="total"><th colSpan={2}>TOTAL</th><td colSpan={3}>{money(unpaidTotal)}</td></tr>
              <tr className="daily-balance-spacer"><td colSpan={5} /></tr>
              <tr className="daily-balance-section"><th colSpan={5}>TOTAL SALES OF THE DAY</th></tr>
              <tr><th colSpan={2}>FOOD</th><td colSpan={3}>{canWrite && openShift ? <input aria-label="Food sales amount" type="number" min="0" step="1" value={summaryForm.foodSales} onChange={(event) => setSummaryForm((current) => ({ ...current, foodSales: event.target.value }))} /> : money(foodSales)}</td></tr>
              <tr><th colSpan={2}>BAR (CALCULATED)</th><td colSpan={3}>{money(barSales)}</td></tr>
              <tr className="total"><th colSpan={2}>GRAND TOTAL</th><td colSpan={3}>{money(grossSales)}</td></tr>
              <tr className="daily-balance-spacer"><td colSpan={5} /></tr>
              <tr><th colSpan={2}>CASH SALE RECEIPTS</th><td colSpan={3}>{canWrite && openShift ? <input aria-label="Cash sale receipts amount" type="number" min="0" step="1" value={summaryForm.cashSalesReceiptTotal} onChange={(event) => setSummaryForm((current) => ({ ...current, cashSalesReceiptTotal: event.target.value }))} /> : money(openShift ? Number(summaryForm.cashSalesReceiptTotal || 0) : shift.totals.cashSalesReceiptTotal ?? 0)}</td></tr>
              <tr><th colSpan={2}>MRA RECEIPTS</th><td colSpan={3}>{canWrite && openShift ? <input aria-label="MRA receipts amount" type="number" min="0" step="1" value={closeForm.mraReceiptTotal} onChange={(event) => setCloseForm((current) => ({ ...current, mraReceiptTotal: event.target.value }))} /> : closeForm.mraReceiptTotal === "" ? "Not declared" : money(Number(closeForm.mraReceiptTotal))}</td></tr>
              <tr className="total"><th colSpan={2}>TOTAL</th><td colSpan={3}>{money(receiptTotal)}</td></tr>
              <tr><th colSpan={2}>LESS FAMILY</th><td colSpan={3}>{money(familyTotal)}</td></tr>
              <tr className="total"><th colSpan={2}>TOTAL</th><td colSpan={3}>{money(receiptTotal - familyTotal)}</td></tr>
              <tr><th colSpan={2}>VS DECLARED</th><td colSpan={3}>{canWrite && openShift ? (
                <div className="daily-balance-inline-cell">
                  <label>Cashbook <input aria-label="Cashbook declared amount" type="number" min="0" step="1" value={closeForm.cashBookReceiptTotal} onChange={(event) => setCloseForm((current) => ({ ...current, cashBookReceiptTotal: event.target.value }))} /></label>
                  <label>Drawer <input aria-label="Cash counted in drawer" type="number" min="0" step="1" value={closeForm.countedCash} onChange={(event) => setCloseForm((current) => ({ ...current, countedCash: event.target.value }))} /></label>
                </div>
              ) : closeForm.cashBookReceiptTotal === "" ? "Cashbook: not declared" : `Cashbook ${money(Number(closeForm.cashBookReceiptTotal))} · Drawer ${closeForm.countedCash === "" ? "not counted" : money(Number(closeForm.countedCash))}`}</td></tr>
              <tr className="total"><th colSpan={2}>SHORT/OVERAGE</th><td colSpan={3}>{cashVarianceLabel}</td></tr>
              <tr><th colSpan={2}>BARTENDER NAME:</th><td colSpan={3}>{canWrite && openShift ? (
                <input
                  aria-label="Staff on duty"
                  placeholder="Enter name(s) on duty"
                  maxLength={160}
                  value={dutyStaffLabel}
                  onChange={(event) => setDutyStaffLabel(event.target.value)}
                />
              ) : dutyStaffLabel || "Not recorded"}</td></tr>
              <tr><th colSpan={2}>SIGNATURE</th><td colSpan={3} className="daily-balance-signature">&nbsp;</td></tr>
            </tbody>
          </table>
        </article>

        {canWrite && openShift ? (
          <div className="daily-balance-actions">
            <button type="button" className="admin-btn admin-btn-primary" disabled={busy} onClick={() => void saveShiftSummary()}><CheckCircle2 size={14} /> Save sheet figures</button>
            <button type="button" className="admin-btn" disabled={busy} onClick={() => void saveDutyStaff()}>Save staff on duty</button>
            <button type="button" className="admin-btn" disabled={busy} onClick={() => void saveShiftChecks()}>Save declared figures</button>
            <button type="button" className="admin-btn" disabled={busy || !shift.summary || shift.totals.pendingExpenses > 0} onClick={() => {
              if (!closeForm.countedCash.trim()) {
                setError("Enter the cash counted in the drawer before closing the shift.");
                return;
              }
              void finalizeShift();
            }}>Close shift</button>
            {shift.totals.pendingExpenses > 0 && <small>Review or reject pending expenses before closing this shift.</small>}
          </div>
        ) : null}
      </>
    );
  };

  const pageTitle: Record<string, string> = {
    overview: "Hospitality sales overview",
    shift: "Shift register",
    sheet: "Daily balance sheet",
    expenses: "Shift expenses",
    unpaid: "Unpaid customer accounts",
    family: "Family account register",
    closeout: "Shift closeout & balancing",
    report: "Shift balancing report",
    archive: "Saved shift reports",
  };

  return (
    <div className="hospitality-sales-console" style={{ display: "grid", gap: 18 }}>
      <section className="admin-dashboard-intro">
        <div>
          <span className="admin-dashboard-eyebrow"><Wallet size={14} /> SALES & SHIFT CONTROL</span>
          <h1>{pageTitle[view] ?? pageTitle.overview}</h1>
          <p>Two operational shifts: 06:00–14:00 and 14:00 until close. Room bookings remain a separate ledger.</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
          {view === "archive"
            ? <label>Archive month<input type="month" value={month} onChange={(event) => setMonth(event.target.value || today().slice(0, 7))} /></label>
            : <label>Business date<input type="date" value={date} onChange={(event) => setDate(event.target.value || today())} /></label>}
          <button type="button" className="admin-btn" disabled={loading} onClick={() => void load()}>{loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} Refresh</button>
        </div>
      </section>
      {notice && <p role="status" className="admin-success-banner">{notice}</p>}
      {error && <p role="alert" className="booking-error-banner">{error}</p>}
      {loading ? <p>Loading shift records…</p> : (
        <>
          {view === "overview" && renderOverview()}
          {view === "shift" && renderShift()}
          {view === "sheet" && renderDailyBalanceSheet()}
          {view === "expenses" && renderExpenses()}
          {view === "unpaid" && renderUnpaid()}
          {view === "family" && renderFamily()}
          {view === "closeout" && renderCloseout()}
          {view === "report" && renderBalancingReport()}
          {view === "archive" && renderArchive()}
        </>
      )}
      <style jsx global>{`
        .hospitality-sales-console { color: #26352b; }
        .hospitality-sales-console > .admin-card { gap: 14px; padding: 18px; border: 1px solid #e6e9e1; border-radius: 15px; background: linear-gradient(150deg, #fff, #fcfcfa); box-shadow: 0 7px 22px rgb(34 49 39 / 5%); }
        .hospitality-sales-console > .admin-card > h2, .hospitality-sales-console > .admin-card > form h2 { margin: 0; color: #263d32; font-size: 17px; letter-spacing: -.02em; }
        .hospitality-sales-console > .admin-card > p, .hospitality-sales-console > .admin-card > div > p { margin: 0; color: #70796f; font-size: 11px; line-height: 1.55; }
        .hospitality-sales-console :is(.admin-card, .hospitality-overview-chart, .hospitality-archive-summary, .hospitality-balancing-toolbar, .hospitality-balancing-sheet) :focus-visible { outline: 3px solid rgb(57 116 91 / 35%); outline-offset: 2px; }
        .hospitality-sales-console input:not([type="checkbox"]):focus, .hospitality-sales-console select:focus { border-color: #568268; box-shadow: 0 0 0 3px rgb(57 116 91 / 12%); outline: 0; }
        .hospitality-shift-picker { align-items: center; padding: 10px; border: 1px solid #e5e9e1; border-radius: 13px; background: #f9faf7; }
        .hospitality-shift-picker .admin-btn { min-height: 38px; border-color: #e0e5dc; background: #fff; font-size: 10px; }
        .hospitality-shift-picker .admin-btn-primary { border-color: #326b53; background: #326b53; color: #fff; }
        .hospitality-ledger-table-wrap { border-color: #e5e9e1; border-radius: 12px; box-shadow: inset 0 1px 2px rgb(32 54 45 / 3%); }
        .hospitality-ledger-table th { background: #f3f6f1; color: #405447; }
        .hospitality-ledger-table tbody tr:nth-child(even) { background: #fcfcfa; }
        .hospitality-ledger-table tbody tr:hover { background: #f6f8f3; }
        .hospitality-ledger-table tfoot th { background: #f4f6f0; }
        .hospitality-overview-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
        .hospitality-overview-metric { position: relative; display: grid; gap: 8px; min-width: 0; padding: 16px; overflow: hidden; border: 1px solid #e6e9e1; border-radius: 15px; background: linear-gradient(145deg, #fff 20%, #fafbf8); box-shadow: 0 7px 20px rgb(34 49 39 / 5%); }
        .hospitality-overview-metric::after { position: absolute; inset: auto -16px -32px auto; width: 92px; height: 92px; border-radius: 50%; background: var(--metric-tint, #f8f0e5); content: ""; opacity: .68; }
        .hospitality-overview-metric.is-food { --metric-accent: #b96e20; --metric-tint: #fff0dc; }
        .hospitality-overview-metric.is-bar { --metric-accent: #326b53; --metric-tint: #e8f2ea; }
        .hospitality-overview-metric.is-receipts { --metric-accent: #496a8a; --metric-tint: #eaf1f8; }
        .hospitality-overview-metric.is-expenses { --metric-accent: #9a5c4c; --metric-tint: #f9ece8; }
        .hospitality-overview-metric-heading { display: flex; align-items: center; gap: 9px; color: var(--metric-accent, #526455); }
        .hospitality-overview-metric-heading > span { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; background: var(--metric-tint, #f1f3ee); }
        .hospitality-overview-metric-heading small { color: #5f6b60; font-size: 11px; font-weight: 750; }
        .hospitality-overview-metric > strong { position: relative; z-index: 1; color: #20382f; font-size: clamp(17px, 2vw, 23px); line-height: 1.15; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
        .hospitality-overview-metric > p { position: relative; z-index: 1; margin: 0; color: #788076; font-size: 10px; line-height: 1.4; }
        .hospitality-overview-charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch; gap: 14px; }
        .hospitality-overview-chart { display: grid; align-content: start; gap: 16px; min-width: 0; padding: 18px; border: 1px solid #e6e9e1; border-radius: 16px; background: linear-gradient(150deg, #fff, #fcfcfa); box-shadow: 0 7px 22px rgb(34 49 39 / 5%); }
        .hospitality-collection-chart { grid-column: 1 / -1; }
        .hospitality-overview-chart-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
        .hospitality-chart-eyebrow { color: #a26d31; font-size: 9px; font-weight: 850; letter-spacing: .13em; }
        .hospitality-overview-chart-heading h2 { margin: 3px 0 0; color: #263d32; font-size: 17px; letter-spacing: -.02em; }
        .hospitality-chart-total { flex: 0 0 auto; color: #263d32; font-size: 13px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .hospitality-mix-content { display: flex; align-items: center; justify-content: center; gap: clamp(12px, 3vw, 28px); min-width: 0; }
        .hospitality-mix-donut { position: relative; flex: 0 0 124px; width: 124px; height: 124px; }
        .hospitality-mix-donut svg { display: block; width: 100%; height: 100%; }
        .hospitality-mix-donut circle { stroke-linecap: round; }
        .hospitality-mix-donut > div { position: absolute; inset: 0; display: grid; align-content: center; justify-items: center; gap: 3px; padding: 0 20px; text-align: center; }
        .hospitality-mix-donut small { color: #788076; font-size: 9px; }
        .hospitality-mix-donut strong { color: #263d32; font-size: 11px; white-space: nowrap; }
        .hospitality-mix-legend { display: grid; gap: 14px; min-width: 0; flex: 1; }
        .hospitality-mix-legend > div { display: grid; grid-template-columns: 10px minmax(0, 1fr); align-items: start; gap: 0 8px; }
        .hospitality-chart-swatch { grid-row: span 2; width: 9px; height: 9px; margin-top: 4px; border-radius: 50%; }
        .hospitality-chart-swatch.is-food, .hospitality-chart-legend i.is-food { background: #d98b35; }
        .hospitality-chart-swatch.is-bar, .hospitality-chart-legend i.is-bar { background: #39745b; }
        .hospitality-mix-legend span strong { display: block; color: #314238; font-size: 11px; }
        .hospitality-mix-legend span small { display: block; margin-top: 2px; color: #81877d; font-size: 9px; }
        .hospitality-mix-legend b { grid-column: 2; margin-top: 3px; color: #263d32; font-size: 11px; font-variant-numeric: tabular-nums; }
        .hospitality-chart-empty { margin: 0; padding: 14px; border: 1px dashed #dfe4da; border-radius: 10px; color: #757d73; font-size: 11px; line-height: 1.5; }
        .hospitality-chart-legend { display: flex; align-items: center; gap: 10px; color: #687368; font-size: 9px; }
        .hospitality-chart-legend span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
        .hospitality-chart-legend i, .hospitality-collection-legend i { width: 8px; height: 8px; border-radius: 50%; }
        .hospitality-shift-chart-rows { display: grid; gap: 19px; }
        .hospitality-shift-chart-row { display: grid; grid-template-columns: 78px minmax(0, 1fr) minmax(62px, auto); align-items: center; gap: 8px; }
        .hospitality-shift-chart-label strong, .hospitality-shift-chart-label small { display: block; }
        .hospitality-shift-chart-label strong { color: #38483d; font-size: 10px; }
        .hospitality-shift-chart-label small { margin-top: 2px; color: #82887e; font-size: 8px; }
        .hospitality-shift-chart-bars { display: flex; height: 14px; overflow: hidden; border-radius: 20px; background: #f1f2ee; }
        .hospitality-shift-chart-bars span { min-width: 0; transition: width .25s ease; }
        .hospitality-shift-chart-bars .is-food { background: linear-gradient(90deg, #dc9a4e, #c47928); }
        .hospitality-shift-chart-bars .is-bar { background: linear-gradient(90deg, #6e9c7d, #39745b); }
        .hospitality-shift-chart-total { color: #34443a; font-size: 9px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .hospitality-shift-chart-axis { display: flex; justify-content: space-between; grid-column: 2 / -1; margin-top: -13px; color: #899087; font-size: 8px; }
        .hospitality-collection-breakdown { display: grid; gap: 12px; }
        .hospitality-collection-track { display: flex; height: 16px; overflow: hidden; border-radius: 20px; background: #f1f2ee; }
        .hospitality-collection-track .is-cash { background: linear-gradient(90deg, #d99a4e, #c47928); }
        .hospitality-collection-track .is-cashless { background: linear-gradient(90deg, #6e9c7d, #39745b); }
        .hospitality-collection-legend { display: flex; flex-wrap: wrap; gap: 10px 24px; }
        .hospitality-collection-legend > span { display: inline-flex; align-items: center; gap: 6px; color: #687368; font-size: 10px; }
        .hospitality-collection-legend > span > svg { color: #526455; }
        .hospitality-collection-legend > span strong { margin-left: 3px; color: #2e4035; font-variant-numeric: tabular-nums; }
        .hospitality-collection-legend i.is-cash { background: #cc812e; }
        .hospitality-collection-legend i.is-cashless { background: #39745b; }
        .hospitality-shift-performance { display: grid; gap: 13px; }
        .hospitality-shift-performance-heading h2 { margin: 3px 0 0; color: #263d32; font-size: 17px; }
        .hospitality-shift-performance-heading p { margin: 4px 0 0; color: #747d72; font-size: 11px; line-height: 1.5; }
        .hospitality-shift-performance-card { display: grid; gap: 12px; padding: 15px; border: 1px solid #e5e9e1; border-radius: 13px; background: #fcfcfa; }
        .hospitality-shift-performance-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .hospitality-shift-performance-title > div strong, .hospitality-shift-performance-title > div small { display: block; }
        .hospitality-shift-performance-title > div strong { color: #304137; font-size: 12px; }
        .hospitality-shift-performance-title > div small { margin-top: 2px; color: #82887e; font-size: 9px; }
        .hospitality-shift-status { padding: 4px 8px; border: 1px solid #dfe4da; border-radius: 20px; color: #667266; font-size: 9px; font-weight: 750; }
        .hospitality-shift-status.is-open { border-color: #efdbb9; background: #fff7e9; color: #8a5d19; }
        .hospitality-shift-status.is-closed { border-color: #c8dfcc; background: #eff8f0; color: #326a3e; }
        .hospitality-shift-performance-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
        .hospitality-shift-performance-metrics > div { display: grid; gap: 4px; min-width: 0; padding: 9px; border: 1px solid #e9ece6; border-radius: 9px; background: #fff; }
        .hospitality-shift-performance-metrics span { color: #7a8177; font-size: 9px; }
        .hospitality-shift-performance-metrics strong { color: #34453a; font-size: 10px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
        .hospitality-shift-performance-card > .admin-btn { justify-self: start; min-height: 34px; font-size: 10px; }
        .hospitality-archive-summary { display: grid; gap: 14px; padding: 18px; border: 1px solid #e6e9e1; border-radius: 15px; background: linear-gradient(150deg, #fff, #fcfcfa); box-shadow: 0 7px 22px rgb(34 49 39 / 5%); }
        .hospitality-archive-heading h2 { margin: 3px 0 0; color: #263d32; font-size: 17px; }
        .hospitality-archive-heading p { margin: 4px 0 0; color: #747d72; font-size: 11px; }
        .hospitality-archive-metrics { grid-template-columns: repeat(4, minmax(0, 1fr)); }
        .hospitality-month-trend { grid-column: 1 / -1; }
        .hospitality-month-trend-chart { min-width: 0; overflow-x: auto; }
        .hospitality-month-trend-chart svg { display: block; width: 100%; min-width: 390px; height: 170px; overflow: visible; }
        .hospitality-month-trend-chart text { fill: #879084; font-size: 9px; }
        .hospitality-trend-gridline { stroke: #edf0ea; stroke-width: 1; }
        .hospitality-trend-line { fill: none; stroke: #39745b; stroke-linecap: round; stroke-linejoin: round; stroke-width: 3; }
        .hospitality-trend-point { fill: #fff; stroke: #39745b; stroke-width: 2; }
        .hospitality-sales-console label { display: grid; gap: 5px; color: #4a4b43; font-size: 12px; font-weight: 650; }
        .hospitality-sales-console input:not([type="checkbox"]), .hospitality-sales-console select {
          box-sizing: border-box; width: 100%; min-height: 40px; padding: 9px 10px;
          border: 1px solid #d5d9d1; border-radius: 8px; background: #fff; color: #222820; font: inherit;
        }
        .hospitality-ledger-form-row { display: grid; grid-template-columns: minmax(120px, .7fr) minmax(150px, 1.4fr) 90px 130px auto; gap: 8px; align-items: end; }
        .hospitality-summary-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
        .hospitality-cashless-row { display: grid; grid-template-columns: minmax(130px, .8fr) minmax(180px, 1.2fr) minmax(130px, .8fr) auto; gap: 9px; align-items: end; padding: 10px; border: 1px solid #e1e4dc; border-radius: 9px; background: #fafbf8; }
        .hospitality-ledger-table-wrap { overflow: auto; border: 1px solid #e1e4dc; border-radius: 11px; background: #fff; }
        .hospitality-ledger-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .hospitality-ledger-table th, .hospitality-ledger-table td { padding: 10px 11px; border-bottom: 1px solid #e9ece5; text-align: left; vertical-align: top; white-space: nowrap; }
        .hospitality-ledger-table th { position: sticky; top: 0; background: #f3f5ef; color: #475044; font-size: 10px; letter-spacing: .04em; text-transform: uppercase; }
        .hospitality-ledger-table tr:last-child td { border-bottom: 0; }
        .hospitality-ledger-table tfoot th { padding: 10px 11px; border-top: 1px solid #d5d9d1; background: #f3f5ef; text-align: left; }
        .family-month-heading { display: flex; align-items: end; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
        .family-month-heading h2, .family-month-heading p { margin: 0; }
        .family-month-heading p { margin-top: 4px; color: #657064; font-size: 13px; }
        .family-month-heading label { min-width: 180px; }
        .hospitality-sales-console .family-member-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
        .hospitality-sales-console .family-member-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px; border: 1px solid #e1e4dc; border-radius: 9px; background: #fff; }
        .hospitality-sales-console .family-member-list li.is-inactive { background: #f8f8f6; }
        .family-member-details { display: grid; gap: 3px; min-width: 0; }
        .family-member-details small { color: #657064; overflow-wrap: anywhere; }
        .family-member-actions { display: flex; align-items: center; justify-content: end; gap: 9px; flex-wrap: wrap; }
        .family-member-status { padding: 3px 8px; border-radius: 20px; font-size: 11px; font-weight: 700; }
        .family-member-status.is-active { background: #edf6ee; color: #28613a; }
        .family-member-status.is-inactive { background: #f0efec; color: #66655e; }
        .closeout-card { gap: 20px !important; }
        .closeout-page-heading { display: flex; align-items: start; justify-content: space-between; gap: 14px; padding-bottom: 16px; border-bottom: 1px solid #e1e4dc; }
        .closeout-page-heading h2, .closeout-page-heading p { margin: 0; }
        .closeout-page-heading h2 { margin-top: 3px; }
        .closeout-page-heading p { margin-top: 5px; color: #657064; font-size: 13px; }
        .closeout-eyebrow { color: #82612e; font-size: 10px; font-weight: 800; letter-spacing: .12em; }
        .closeout-status { flex: 0 0 auto; padding: 5px 10px; border: 1px solid #e3c991; border-radius: 20px; background: #fff7e7; color: #805713; font-size: 11px; font-weight: 750; }
        .closeout-status.closed { border-color: #b8d7bf; background: #eff8f0; color: #27623b; }
        .closeout-block { display: grid; gap: 10px; }
        .closeout-block-heading h3 { margin: 0; color: #373c31; font-size: 15px; }
        .closeout-block-heading p { margin: 4px 0 0; color: #657064; font-size: 12px; line-height: 1.5; }
        .closeout-metric-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 185px), 1fr)); gap: 10px; }
        .closeout-metric-card { display: grid; align-content: start; gap: 5px; min-width: 0; padding: 13px; border: 1px solid #e1e4dc; border-radius: 11px; background: #fff; }
        .closeout-metric-card > span { color: #62685d; font-size: 11px; font-weight: 700; }
        .closeout-metric-card > strong { color: #26352b; font-size: 18px; line-height: 1.25; overflow-wrap: anywhere; }
        .closeout-metric-card > small { color: #73796e; font-size: 10px; line-height: 1.45; }
        .closeout-metric-card.is-primary { border-color: #d8bd8b; background: #fff8eb; }
        .closeout-metric-card.is-primary > strong { color: #78501b; }
        .closeout-metric-card.is-negative { border-color: #e4b7ae; background: #fff3f0; }
        .closeout-metric-card.is-negative > strong { color: #a13424; }
        .closeout-metric-card.is-warning { border-color: #e3c991; background: #fff7e7; }
        .closeout-metric-card.is-warning > strong { color: #805713; }
        .closeout-metric-card.is-balanced { border-color: #b8d7bf; background: #eff8f0; }
        .closeout-metric-card.is-balanced > strong { color: #27623b; }
        .closeout-cashless-panel { display: grid; gap: 10px; padding: 15px; border: 1px solid #e1e4dc; border-radius: 12px; background: #fafbf8; }
        .closeout-empty-state { display: grid; gap: 4px; padding: 12px 14px; border: 1px dashed #d5d9d1; border-radius: 9px; background: #fff; }
        .closeout-empty-state strong { color: #41483d; font-size: 12px; }
        .closeout-empty-state p { margin: 0; color: #657064; font-size: 12px; line-height: 1.5; }
        .closeout-final-form { display: grid; gap: 13px; padding: 16px; border: 1px solid #dfe3da; border-radius: 12px; background: #f7f8f4; }
        .closeout-final-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 12px; }
        .closeout-validation-message { margin: 0; padding: 10px 12px; border: 1px solid #edc17a; border-radius: 8px; background: #fff7e7; color: #76500f; font-size: 12px; }
        .closeout-submit { justify-self: start; }
        .closeout-closed-details { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 9px; padding: 15px; border: 1px solid #dfe3da; border-radius: 12px; background: #f7f8f4; }
        .closeout-closed-details h3 { grid-column: 1 / -1; margin: 0 0 2px; font-size: 14px; }
        .closeout-closed-details > div { display: flex; justify-content: space-between; gap: 12px; padding: 9px 10px; border: 1px solid #e1e4dc; border-radius: 8px; background: #fff; font-size: 12px; }
        .closeout-closed-details > div span { color: #657064; }
        .closeout-closed-details > div strong { text-align: right; }
        .hospitality-sales-console .admin-success-banner { margin: 0; padding: 11px 14px; border: 1px solid #b9d8bd; border-radius: 9px; background: #eff8ef; color: #24552d; }
        @media (max-width: 720px) {
          .hospitality-overview-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .hospitality-overview-charts { grid-template-columns: 1fr; }
          .hospitality-collection-chart { grid-column: auto; }
          .hospitality-shift-performance-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .hospitality-ledger-form-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .hospitality-ledger-form-row > label:nth-child(2) { grid-column: span 2; }
          .hospitality-cashless-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 520px) {
          .hospitality-overview-metrics { gap: 8px; }
          .hospitality-overview-metric { padding: 12px; }
          .hospitality-overview-metric > p { font-size: 9px; }
          .hospitality-overview-chart { padding: 14px; }
          .hospitality-mix-content { justify-content: space-between; gap: 10px; }
          .hospitality-mix-donut { flex-basis: 110px; width: 110px; height: 110px; }
          .hospitality-shift-chart-row { grid-template-columns: 70px minmax(0, 1fr) 58px; gap: 6px; }
          .hospitality-shift-chart-total { font-size: 8px; }
          .closeout-page-heading { flex-direction: column; }
          .closeout-metric-grid, .closeout-final-fields { grid-template-columns: 1fr; }
          .closeout-submit { width: 100%; justify-content: center; }
          .closeout-closed-details > div { flex-direction: column; gap: 3px; }
          .closeout-closed-details > div strong { text-align: left; }
        }
        .hospitality-balancing-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px; border: 1px solid #e1e4dc; border-radius: 12px; background: #fff; }
        .hospitality-balancing-toolbar h2, .hospitality-balancing-toolbar p { margin: 0; }
        .hospitality-balancing-toolbar p { margin-top: 5px; color: #657064; font-size: 13px; }
        .hospitality-balancing-guide { display: grid; gap: 4px; padding: 12px 14px; border-left: 4px solid #db8a27; border-radius: 7px; background: #fff8ed; color: #514638; font-size: 12px; line-height: 1.5; }
        .hospitality-balancing-demo-banner { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 12px 14px; border: 1px solid #edc17a; border-radius: 9px; background: #fff3d8; color: #644516; font-size: 12px; }
        .hospitality-balancing-demo-banner strong { letter-spacing: .06em; }
        .hospitality-balancing-sheet { display: grid; gap: 15px; padding: 24px; border: 1px solid #dfe3da; border-radius: 14px; background: #fff; color: #252820; box-shadow: 0 8px 26px rgb(34 38 29 / 7%); }
        .hospitality-balancing-header { display: flex; align-items: center; gap: 15px; padding-bottom: 14px; border-bottom: 2px solid #d89032; }
        .hospitality-balancing-header img { width: 58px; height: 58px; object-fit: contain; }
        .hospitality-balancing-header > div { flex: 1; }
        .hospitality-balancing-header span { color: #82612e; font-size: 10px; font-weight: 800; letter-spacing: .13em; text-transform: uppercase; }
        .hospitality-balancing-header h2 { margin: 3px 0; font: 700 23px Georgia, serif; }
        .hospitality-balancing-header p { margin: 0; color: #606357; font-size: 12px; }
        .hospitality-balancing-status { padding: 6px 9px; border: 1px solid #d5d9d1; border-radius: 20px; font-size: 9px; letter-spacing: .06em; }
        .hospitality-balancing-status.closed { border-color: #b8d7bf; background: #eff8f0; color: #27623b; }
        .hospitality-balancing-status.open { border-color: #f0d7a9; background: #fff7e7; color: #875a13; }
        .hospitality-balancing-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
        .hospitality-balancing-facts > div { display: grid; gap: 3px; padding: 9px 10px; border: 1px solid #e5e7e1; border-radius: 7px; }
        .hospitality-balancing-facts small, .hospitality-balancing-cash-reconciliation small { color: #6a6e63; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; }
        .hospitality-balancing-facts strong { font-size: 11px; }
        .hospitality-balancing-section { display: grid; gap: 7px; }
        .hospitality-balancing-section h3 { margin: 0; padding-bottom: 5px; border-bottom: 1px solid #dfe3da; color: #373c31; font-size: 13px; }
        .hospitality-balancing-table { width: 100%; border-collapse: collapse; font-size: 10px; }
        .hospitality-balancing-table th, .hospitality-balancing-table td { padding: 6px 7px; border: 1px solid #e2e5df; text-align: left; vertical-align: top; }
        .hospitality-balancing-table thead th { background: #f3f5ef; color: #465044; font-size: 9px; text-transform: uppercase; }
        .hospitality-balancing-table td:nth-last-child(-n+2), .hospitality-balancing-table tfoot td { text-align: right; white-space: nowrap; }
        .hospitality-balancing-table .total th, .hospitality-balancing-table .total td { background: #f7f6f1; font-weight: 750; }
        .hospitality-balancing-cash-reconciliation { display: grid; grid-template-columns: repeat(7, auto) 1fr; align-items: center; gap: 8px; padding: 10px; border: 1px solid #e2e5df; border-radius: 8px; background: #fafbf8; }
        .hospitality-balancing-cash-reconciliation > div { display: grid; gap: 3px; }
        .hospitality-balancing-cash-reconciliation strong { font-size: 11px; }
        .hospitality-balancing-cash-reconciliation > span { color: #777b70; font-weight: 700; }
        .hospitality-balancing-cash-reconciliation .variance { grid-column: 1 / -1; display: flex; justify-content: space-between; gap: 10px; padding-top: 7px; border-top: 1px solid #dfe3da; }
        .hospitality-balancing-columns { grid-template-columns: 1fr 1fr; align-items: start; gap: 14px; }
        .hospitality-balancing-empty { margin: 0; color: #73776d; font-size: 11px; }
        .hospitality-balancing-cashbook { grid-template-columns: repeat(3, 1fr); align-items: center; }
        .hospitality-balancing-cashbook h3, .hospitality-balancing-cashbook p { grid-column: 1 / -1; }
        .hospitality-balancing-cashbook > div { display: flex; justify-content: space-between; gap: 10px; padding: 8px 9px; border: 1px solid #e2e5df; border-radius: 7px; font-size: 10px; }
        .hospitality-balancing-signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 22px; padding-top: 9px; border-top: 1px solid #dfe3da; }
        .hospitality-balancing-signatures > div { display: grid; gap: 5px; min-height: 55px; }
        .hospitality-balancing-signatures span, .hospitality-balancing-signatures i { color: #51564b; font-size: 10px; font-style: normal; }
        .hospitality-balancing-signatures > small { grid-column: 1 / -1; color: #74786f; font-size: 9px; }
        .daily-balance-sheet { gap: 12px; max-width: 860px; margin-inline: auto; }
        .daily-balance-sheet .hospitality-balancing-header h2 { font-size: clamp(16px, 2vw, 22px); }
        .daily-balance-table { table-layout: fixed; font-size: 11px; }
        .daily-balance-table th, .daily-balance-table td { padding: 8px 10px; }
        .daily-balance-table td { font-variant-numeric: tabular-nums; }
        .daily-balance-table .daily-balance-section th { background: #e9eee7; color: #263d32; font-size: 11px; letter-spacing: .04em; }
        .daily-balance-table .daily-balance-columns th { background: #f5f6f2; font-size: 9px; letter-spacing: .05em; }
        .daily-balance-table .daily-balance-spacer td { height: 10px; padding: 0; border: 0; }
        .daily-balance-table .daily-balance-empty { color: #777d74; font-style: italic; }
        .daily-balance-table .daily-balance-signature { height: 30px; border-bottom: 1px solid #6c716a; }
        .daily-balance-table input, .daily-balance-table select { width: 100%; min-width: 0; padding: 5px 7px; border: 1px solid #ccd5ca; border-radius: 5px; background: #fff; color: #26352b; font: inherit; }
        .daily-balance-table input[type="number"] { text-align: right; }
        .daily-balance-inline-cell { display: flex; flex-direction: column; align-items: stretch; gap: 5px; }
        .daily-balance-inline-cell label { display: grid; gap: 4px; color: #48564b; font-size: 9px; font-weight: 650; }
        .daily-balance-inline-cell form { margin: 0; }
        .daily-balance-entry-row td { background: #fffdf6; }
        .daily-balance-actions { display: flex; flex-wrap: wrap; gap: 8px; }
        @media (max-width: 720px) {
          .hospitality-balancing-toolbar { align-items: flex-start; flex-direction: column; }
          .hospitality-balancing-toolbar > div:last-child { align-items: stretch; }
          .hospitality-balancing-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .hospitality-balancing-columns, .hospitality-balancing-cashbook { grid-template-columns: 1fr; }
          .hospitality-balancing-cashbook h3, .hospitality-balancing-cashbook p { grid-column: auto; }
          .hospitality-balancing-cash-reconciliation { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .daily-balance-sheet { padding: 12px; }
          .daily-balance-table { font-size: 9px; }
          .daily-balance-table th, .daily-balance-table td { padding: 6px; }
          .daily-balance-inline-cell .admin-btn { padding: 5px 7px; font-size: 9px; }
        }
        @media print {
          @page { size: landscape; margin: 10mm; }
          body * { visibility: hidden !important; }
          .daily-balance-entry-row { display: none !important; }
          #hospitality-balancing-sheet, #hospitality-balancing-sheet * { visibility: visible !important; }
          .admin-header, .admin-shell > [aria-label="Admin navigation"], .admin-mobile-nav { display: none !important; }
          .admin-portal:has(#hospitality-balancing-sheet) .admin-shell,
          .admin-portal:has(#hospitality-balancing-sheet) .admin-main-panel,
          .admin-portal:has(#hospitality-balancing-sheet) .hospitality-sales-console { display: block !important; width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; position: static !important; }
          .admin-main-panel > :not(.hospitality-sales-console),
          .hospitality-sales-console:has(#hospitality-balancing-sheet) > :not(#hospitality-balancing-sheet) { display: none !important; }
          #hospitality-balancing-sheet { position: static; width: auto; min-width: 0; margin: 0; padding: 8px; border: 0; border-radius: 0; box-shadow: none; background: #fff; font-family: Arial, Helvetica, sans-serif; font-size: 9px; }
          .hospitality-balancing-table { table-layout: fixed; }
          .hospitality-balancing-table th, .hospitality-balancing-table td { white-space: normal; overflow-wrap: anywhere; }
          .hospitality-balancing-toolbar, .hospitality-balancing-guide { display: none !important; }
          .hospitality-balancing-section, .hospitality-balancing-cash-reconciliation, .hospitality-balancing-signatures { break-inside: avoid; }
          .hospitality-balancing-table thead { display: table-header-group; }
          .hospitality-balancing-table tr { break-inside: avoid; }
          .hospitality-balancing-header h2 { font-size: 20px; }
          .hospitality-balancing-header img { width: 48px; height: 48px; }
        }
      `}</style>
    </div>
  );
}
