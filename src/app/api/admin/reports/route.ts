import { and, asc, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  auditLogTable,
  bookings,
  expensesTable,
  invoicesTable,
  mraTaxPeriodsTable,
  mraTaxRemittancesTable,
  nightAuditTable,
  paymentsTable,
  staffTable,
} from "@/db/schema";
import { isMotelManagerRole, readSession } from "@/lib/staff-auth";
import { formatMalawi, malawiDatePart } from "@/lib/time";
import { buildMraTaxSnapshot, type MraTaxSnapshot } from "@/lib/mra-tax-report";

export const dynamic = "force-dynamic";

type ReportColumn = { key: string; label: string };
type ReportRow = Record<string, string | number | null>;
type ReportBreakdown = {
  title: string;
  columns: ReportColumn[];
  rows: ReportRow[];
};
type ActivityEntry = typeof auditLogTable.$inferSelect;
type MraTaxMeta = {
  period: { id: string; preparedBy: string; preparedAt: string } | null;
  remittances: { paidOn: string; amount: number; paymentReference: string; method: string; recordedBy: string; note: string | null }[];
  inputVatExpenses: ReportRow[];
  paidTotal: number;
  amountDue: number;
  remaining: number;
};

const REPORTS = ["overview", "bookings", "expenses", "customer-balances", "mra-vat", "night-audit", "user-activity"] as const;
const REPORT_LABELS: Record<(typeof REPORTS)[number], string> = {
  overview: "Weekly management summary",
  bookings: "Sales & payments",
  expenses: "Expense ledger",
  "customer-balances": "Customer balances",
  "mra-vat": "MRA / VAT summary",
  "night-audit": "Night audit",
  "user-activity": "User activity",
};

function validDate(value: string | null) {
  if (value === null) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00+02:00`);
  return !Number.isNaN(parsed.getTime()) && malawiDatePart(parsed) === value;
}

function inRange(value: string, from: string | null, to: string | null) {
  return (!from || value >= from) && (!to || value <= to);
}

function money(amount: number) {
  return `MWK ${Math.round(amount).toLocaleString("en-US")}`;
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function activityBreakdown(entries: ActivityEntry[]): ReportBreakdown {
  const grouped = new Map<string, {
    user: string;
    role: string;
    actions: Set<string>;
    latest: Date;
    events: number;
  }>();

  for (const entry of entries) {
    const key = entry.actorId ?? entry.actorEmail ?? entry.actorLabel ?? entry.actor;
    const existing = grouped.get(key);
    if (existing) {
      existing.events += 1;
      existing.actions.add(entry.action);
      if (entry.createdAt > existing.latest) existing.latest = entry.createdAt;
      continue;
    }
    grouped.set(key, {
      user: entry.actorLabel ?? entry.actorEmail ?? entry.actor,
      role: entry.actorRole ?? entry.actor,
      actions: new Set([entry.action]),
      latest: entry.createdAt,
      events: 1,
    });
  }

  return {
    title: "Activity summary by user",
    columns: [
      { key: "user", label: "User" },
      { key: "role", label: "Role" },
      { key: "events", label: "Activity events" },
      { key: "actionTypes", label: "Action types" },
      { key: "latest", label: "Most recent activity (CAT)" },
    ],
    rows: [...grouped.values()]
      .sort((a, b) => b.events - a.events)
      .map((entry) => ({
        user: entry.user,
        role: entry.role,
        events: entry.events,
        actionTypes: entry.actions.size,
        latest: formatMalawi(entry.latest, { withYear: true }),
      })),
  };
}

export async function GET(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isMotelManagerRole(user.role)) return NextResponse.json({ error: "Motel Manager access required." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") ?? "pdf";
  const reportValue = searchParams.get("report") ?? "overview";
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const userId = searchParams.get("user") || null;
  if (!REPORTS.includes(reportValue as (typeof REPORTS)[number])) {
    return NextResponse.json({ error: "Choose a supported report." }, { status: 400 });
  }
  if (format !== "json" && format !== "pdf") {
    return NextResponse.json({ error: "Choose JSON or print format." }, { status: 400 });
  }
  if (!validDate(from) || !validDate(to) || (from && to && from > to)) {
    return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });
  }

  try {
    const report = reportValue as (typeof REPORTS)[number];
    const [
      staff,
      bookingRecords,
      invoiceRecords,
      paymentRecords,
      expenseRecords,
      auditEntries,
      nightAuditEntries,
    ] = await Promise.all([
      db.select({ id: staffTable.id, staffCode: staffTable.staffCode, name: staffTable.name })
        .from(staffTable).orderBy(asc(staffTable.name)),
      report === "mra-vat" ? Promise.resolve([] as (typeof bookings.$inferSelect)[]) : db.select().from(bookings),
      report === "mra-vat" ? Promise.resolve([] as (typeof invoicesTable.$inferSelect)[]) : db.select().from(invoicesTable),
      report === "mra-vat" ? Promise.resolve([] as (typeof paymentsTable.$inferSelect)[]) : db.select().from(paymentsTable),
      report === "mra-vat" ? Promise.resolve([] as (typeof expensesTable.$inferSelect)[]) : db.select().from(expensesTable),
      report === "mra-vat" ? Promise.resolve([] as (typeof auditLogTable.$inferSelect)[]) : db.select().from(auditLogTable),
      report === "mra-vat" ? Promise.resolve([] as (typeof nightAuditTable.$inferSelect)[]) : db.select().from(nightAuditTable),
    ]);
    const selectedStaff = staff.find((member) => member.id === userId);
    const bookingById = new Map(bookingRecords.map((booking) => [booking.id, booking]));
    const staffMatches = (value: string | null | undefined) => {
      if (!selectedStaff) return true;
      const candidate = value?.toLocaleLowerCase() ?? "";
      return Boolean(candidate) &&
        [selectedStaff.staffCode, selectedStaff.name].some((part) => candidate.includes(part.toLocaleLowerCase()));
    };
    const invoiceMatchesStaff = (invoice: (typeof invoiceRecords)[number]) => {
      if (!selectedStaff) return true;
      const booking = invoice.bookingId ? bookingById.get(invoice.bookingId) : undefined;
      return booking?.assignedStaffId === selectedStaff.id;
    };
    const paymentMatchesStaff = (payment: (typeof paymentRecords)[number]) => {
      if (!selectedStaff) return true;
      const booking = payment.bookingId ? bookingById.get(payment.bookingId) : undefined;
      return booking?.assignedStaffId
        ? booking.assignedStaffId === selectedStaff.id
        : staffMatches(payment.verifiedByLabel);
    };
    const currentBalance = (invoice: (typeof invoiceRecords)[number]) =>
      Math.max(0, invoice.balanceDue ?? invoice.totalAmount - (invoice.amountPaid ?? 0));
    const isIssuedInvoice = (invoice: (typeof invoiceRecords)[number]) =>
      invoice.status === "sent" || invoice.status === "paid";
    const isActiveInvoice = (invoice: (typeof invoiceRecords)[number]) => invoice.status !== "cancelled";
    const invoiceInPeriod = (invoice: (typeof invoiceRecords)[number]) =>
      inRange(malawiDatePart(invoice.issuedAt), from, to) && invoiceMatchesStaff(invoice);
    const paymentDate = (payment: (typeof paymentRecords)[number]) => payment.verifiedAt ?? payment.createdAt;
    const verifiedPayments = paymentRecords.filter((payment) =>
      payment.status === "verified" &&
      inRange(malawiDatePart(paymentDate(payment)), from, to) &&
      paymentMatchesStaff(payment),
    );
    const matchingExpenses = expenseRecords.filter((expense) =>
      inRange(expense.spentOn, from, to) && staffMatches(expense.createdBy),
    );
    const matchingActivity = auditEntries.filter((entry) =>
      inRange(malawiDatePart(entry.createdAt), from, to) &&
      (!selectedStaff || entry.actorId === selectedStaff.id),
    );

    let columns: ReportColumn[] = [];
    let rows: ReportRow[] = [];
    let summary: { label: string; value: string | number }[] = [];
    let breakdown: ReportBreakdown | null = null;
    let note = "";
    let tableTitle = "Report details";
    let recordLabel = "records";
    let mraTax: MraTaxMeta | null = null;
    let reportFrom = from;
    let reportTo = to;

    if (report === "overview") {
      const matchingBookings = bookingRecords.filter((booking) =>
        inRange(malawiDatePart(booking.createdAt), from, to) &&
        (!selectedStaff || booking.assignedStaffId === selectedStaff.id),
      );
      const matchingInvoices = invoiceRecords.filter((invoice) => isActiveInvoice(invoice) && invoiceInPeriod(invoice));
      const billedInvoices = matchingInvoices.filter(isIssuedInvoice);
      const openInvoices = invoiceRecords.filter((invoice) =>
        isActiveInvoice(invoice) && currentBalance(invoice) > 0 && invoiceMatchesStaff(invoice),
      );
      const billedTotal = billedInvoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0);
      const receiptTotal = verifiedPayments.reduce((sum, payment) => sum + payment.amount, 0);
      const expenseTotal = matchingExpenses.reduce((sum, expense) => sum + expense.amount, 0);
      const invoiceTax = billedInvoices.reduce((sum, invoice) => sum + invoice.taxAmount, 0);
      const daily = new Map<string, {
        date: string;
        bookings: number;
        invoices: number;
        billed: number;
        receipts: number;
        expenses: number;
        activity: number;
      }>();
      const day = (date: string) => {
        const existing = daily.get(date);
        if (existing) return existing;
        const created = { date, bookings: 0, invoices: 0, billed: 0, receipts: 0, expenses: 0, activity: 0 };
        daily.set(date, created);
        return created;
      };
      for (const booking of matchingBookings) day(malawiDatePart(booking.createdAt)).bookings += 1;
      for (const invoice of billedInvoices) {
        const dailyEntry = day(malawiDatePart(invoice.issuedAt));
        dailyEntry.invoices += 1;
        dailyEntry.billed += invoice.totalAmount;
      }
      for (const payment of verifiedPayments) day(malawiDatePart(paymentDate(payment))).receipts += payment.amount;
      for (const expense of matchingExpenses) day(expense.spentOn).expenses += expense.amount;
      for (const entry of matchingActivity) day(malawiDatePart(entry.createdAt)).activity += 1;

      rows = [...daily.values()]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((entry) => ({
          date: entry.date,
          bookings: entry.bookings,
          invoices: entry.invoices,
          billed: money(entry.billed),
          receipts: money(entry.receipts),
          expenses: money(entry.expenses),
          cashMovement: money(entry.receipts - entry.expenses),
          activity: entry.activity,
        }));
      columns = [
        { key: "date", label: "Date (CAT)" },
        { key: "bookings", label: "New bookings" },
        { key: "invoices", label: "Issued invoices" },
        { key: "billed", label: "Billed sales" },
        { key: "receipts", label: "Verified receipts" },
        { key: "expenses", label: "Expenses" },
        { key: "cashMovement", label: "Cash movement" },
        { key: "activity", label: "User activity" },
      ];
      breakdown = activityBreakdown(matchingActivity);
      summary = [
        { label: "Billed sales (sent / paid invoices)", value: money(billedTotal) },
        { label: "Verified receipts in period", value: money(receiptTotal) },
        { label: "Recorded expenses in period", value: money(expenseTotal) },
        { label: "Cash movement (not profit)", value: money(receiptTotal - expenseTotal) },
        { label: "Current open invoice balances", value: money(openInvoices.reduce((sum, invoice) => sum + currentBalance(invoice), 0)) },
        { label: "Tax recorded on issued invoices", value: money(invoiceTax) },
        { label: "Active users in period", value: new Set(matchingActivity.map((entry) => entry.actorId ?? entry.actorEmail ?? entry.actorLabel ?? entry.actor)).size },
      ];
      note = "The default period is the last seven days. Billed sales use sent or paid invoices; verified receipts use the date a payment was verified. Cash movement is receipts less recorded expenses, not accounting profit. Current invoice balances include all dates. Tax shown is invoice tax only; MRA filings and remittances are not tracked separately.";
      tableTitle = "Daily operating summary";
      recordLabel = "active days";
    } else if (report === "bookings") {
      const matchingInvoices = invoiceRecords.filter((invoice) => isActiveInvoice(invoice) && invoiceInPeriod(invoice));
      const matchingInvoiceByBooking = new Map(
        matchingInvoices.filter((invoice) => invoice.bookingId).map((invoice) => [invoice.bookingId as string, invoice]),
      );
      const invoiceRows: (ReportRow & { dateSort: string })[] = matchingInvoices.map((invoice) => ({
        date: malawiDatePart(invoice.issuedAt),
        type: invoice.status === "proforma" ? "Pro-forma estimate" : "Invoice",
        reference: invoice.invoiceNumber,
        guest: invoice.guestName,
        phone: invoice.guestPhone,
        booking: invoice.bookingRef,
        room: invoice.roomType,
        status: invoice.status,
        amount: money(invoice.totalAmount),
        tax: money(invoice.taxAmount),
        currentBalance: money(currentBalance(invoice)),
        method: "—",
        dateSort: malawiDatePart(invoice.issuedAt),
      }));
      const receiptRows: (ReportRow & { dateSort: string })[] = verifiedPayments.map((payment) => {
        const booking = payment.bookingId ? bookingById.get(payment.bookingId) : undefined;
        const linkedInvoice = payment.bookingId ? matchingInvoiceByBooking.get(payment.bookingId) : undefined;
        return {
          date: malawiDatePart(paymentDate(payment)),
          type: "Verified receipt",
          reference: payment.txnRef || payment.reference || `RCPT-${payment.id.slice(-8).toUpperCase()}`,
          guest: payment.payerName || booking?.guestName || "—",
          phone: payment.payerPhone || booking?.phone || "—",
          booking: payment.reference || booking?.reference || "—",
          room: booking?.roomType || "—",
          status: "verified",
          amount: money(payment.amount),
          tax: "—",
          currentBalance: linkedInvoice
            ? money(currentBalance(linkedInvoice))
            : booking
              ? money(Math.max(0, booking.totalAmount - (booking.amountPaid ?? 0)))
              : "—",
          method: payment.channel.replace(/_/g, " "),
          dateSort: malawiDatePart(paymentDate(payment)),
        };
      });
      rows = [...invoiceRows, ...receiptRows]
        .sort((a, b) => b.dateSort.localeCompare(a.dateSort))
        .map(({ dateSort: _dateSort, ...row }) => row);
      columns = [
        { key: "date", label: "Date (CAT)" },
        { key: "type", label: "Record type" },
        { key: "reference", label: "Invoice / receipt ref." },
        { key: "guest", label: "Guest / payer" },
        { key: "phone", label: "Phone" },
        { key: "booking", label: "Booking ref." },
        { key: "room", label: "Room" },
        { key: "status", label: "Status" },
        { key: "amount", label: "Amount (MWK)" },
        { key: "tax", label: "Invoice tax (MWK)" },
        { key: "currentBalance", label: "Current balance (MWK)" },
        { key: "method", label: "Payment method" },
      ];
      const billedInvoices = matchingInvoices.filter(isIssuedInvoice);
      summary = [
        { label: "Invoices and estimates", value: matchingInvoices.length },
        { label: "Billed sales (sent / paid)", value: money(billedInvoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0)) },
        { label: "Verified receipts in period", value: money(verifiedPayments.reduce((sum, payment) => sum + payment.amount, 0)) },
        { label: "Current balance on selected invoices", value: money(matchingInvoices.reduce((sum, invoice) => sum + currentBalance(invoice), 0)) },
      ];
      note = "Pro-forma rows are estimates and are excluded from billed sales and the MRA / VAT summary. Receipts are counted on the date they were verified. Current balances are present-day invoice balances, not historical balances as of the selected date.";
      tableTitle = "Invoices and verified receipts";
      recordLabel = "transactions";
    } else if (report === "expenses") {
      const filtered = matchingExpenses.sort((a, b) =>
        b.spentOn.localeCompare(a.spentOn) || b.createdAt.getTime() - a.createdAt.getTime(),
      );
      rows = filtered.map((expense) => ({
        date: expense.spentOn,
        category: expense.category.replace(/_/g, " "),
        description: expense.description,
        amount: money(expense.amount),
        method: expense.method.replace(/_/g, " "),
        paidTo: expense.paidTo,
        approvedBy: expense.approvedBy,
        recordedBy: expense.createdBy,
        note: expense.note,
      }));
      const categories = new Map<string, number>();
      for (const expense of filtered) categories.set(expense.category, (categories.get(expense.category) ?? 0) + expense.amount);
      const topCategory = [...categories.entries()].sort((a, b) => b[1] - a[1])[0];
      summary = [
        { label: "Expense entries", value: filtered.length },
        { label: "Recorded expenses", value: money(filtered.reduce((sum, expense) => sum + expense.amount, 0)) },
        { label: "Largest expense category", value: topCategory ? `${topCategory[0].replace(/_/g, " ")} · ${money(topCategory[1])}` : "—" },
      ];
      columns = [
        { key: "date", label: "Spent on" },
        { key: "category", label: "Category" },
        { key: "description", label: "Description" },
        { key: "amount", label: "Amount (MWK)" },
        { key: "method", label: "Method" },
        { key: "paidTo", label: "Paid to" },
        { key: "approvedBy", label: "Approved by" },
        { key: "recordedBy", label: "Recorded by" },
        { key: "note", label: "Note" },
      ];
      note = "Expenses are shown using the date they were spent. This ledger only reflects expenses recorded in the system and may not include every business cost.";
      tableTitle = "Expense detail";
      recordLabel = "expenses";
    } else if (report === "customer-balances") {
      const openInvoices = invoiceRecords.filter((invoice) =>
        isActiveInvoice(invoice) &&
        currentBalance(invoice) > 0 &&
        invoiceInPeriod(invoice),
      );
      const grouped = new Map<string, {
        guestNames: Set<string>;
        phone: string;
        invoices: string[];
        oldestIssue: string;
        statuses: Set<string>;
        total: number;
        proforma: number;
      }>();
      for (const invoice of openInvoices) {
        const phone = (invoice.guestPhone ?? "").trim();
        const normalizedPhone = phone.replace(/[^\d+]/g, "");
        const key = normalizedPhone || `${invoice.guestName}:${invoice.bookingRef}`;
        const existing = grouped.get(key) ?? {
          guestNames: new Set<string>(),
          phone,
          invoices: [],
          oldestIssue: malawiDatePart(invoice.issuedAt),
          statuses: new Set<string>(),
          total: 0,
          proforma: 0,
        };
        existing.guestNames.add(invoice.guestName);
        existing.invoices.push(invoice.invoiceNumber);
        existing.statuses.add(invoice.status);
        existing.total += currentBalance(invoice);
        if (invoice.status === "proforma") existing.proforma += currentBalance(invoice);
        if (malawiDatePart(invoice.issuedAt) < existing.oldestIssue) existing.oldestIssue = malawiDatePart(invoice.issuedAt);
        grouped.set(key, existing);
      }
      rows = [...grouped.values()]
        .sort((a, b) => b.total - a.total)
        .map((customer) => ({
          customer: [...customer.guestNames].join(", "),
          phone: customer.phone || "—",
          openInvoices: customer.invoices.length,
          invoiceNumbers: customer.invoices.join(", "),
          oldestInvoice: customer.oldestIssue,
          invoiceStatus: [...customer.statuses].join(", "),
          balance: money(customer.total),
          proformaEstimate: money(customer.proforma),
        }));
      columns = [
        { key: "customer", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "openInvoices", label: "Open invoices" },
        { key: "invoiceNumbers", label: "Invoice numbers" },
        { key: "oldestInvoice", label: "Oldest issue date" },
        { key: "invoiceStatus", label: "Invoice status" },
        { key: "balance", label: "Total balance (MWK)" },
        { key: "proformaEstimate", label: "Pro-forma estimate (MWK)" },
      ];
      summary = [
        { label: "Customers with balances", value: grouped.size },
        { label: "Open invoice records", value: openInvoices.length },
        { label: "Total balance on record", value: money(openInvoices.reduce((sum, invoice) => sum + currentBalance(invoice), 0)) },
        { label: "Pro-forma estimates included", value: money(openInvoices.filter((invoice) => invoice.status === "proforma").reduce((sum, invoice) => sum + currentBalance(invoice), 0)) },
      ];
      note = "Balances are current invoice balances grouped by guest phone number. The date range filters invoice issue dates. Pro-forma estimates are identified separately and should not be treated as confirmed receivables until issued.";
      tableTitle = "Current customer balances";
      recordLabel = "customers";
    } else if (report === "mra-vat") {
      const periodFrom = from ?? "1970-01-01";
      const periodTo = to ?? malawiDatePart();
      reportFrom = periodFrom;
      reportTo = periodTo;
      const liveSnapshot = await buildMraTaxSnapshot(periodFrom, periodTo);
      const [savedPeriod] = await db.select().from(mraTaxPeriodsTable)
        .where(and(eq(mraTaxPeriodsTable.periodFrom, periodFrom), eq(mraTaxPeriodsTable.periodTo, periodTo)))
        .limit(1);
      let snapshot: MraTaxSnapshot = liveSnapshot;
      let remittances: {
        paidOn: string;
        amount: number;
        paymentReference: string;
        method: string;
        recordedBy: string;
        note: string | null;
      }[] = [];
      if (savedPeriod) {
        try {
          snapshot = JSON.parse(savedPeriod.snapshotJson) as MraTaxSnapshot;
        } catch (error) {
          console.error("Saved MRA report snapshot could not be parsed", { periodId: savedPeriod.id, error });
          throw new Error("The saved MRA tax report is unreadable. Contact an administrator before filing.");
        }
        remittances = await db.select({
          paidOn: mraTaxRemittancesTable.paidOn,
          amount: mraTaxRemittancesTable.amount,
          paymentReference: mraTaxRemittancesTable.paymentReference,
          method: mraTaxRemittancesTable.method,
          recordedBy: mraTaxRemittancesTable.recordedBy,
          note: mraTaxRemittancesTable.note,
        }).from(mraTaxRemittancesTable)
          .where(eq(mraTaxRemittancesTable.periodId, savedPeriod.id))
          .orderBy(desc(mraTaxRemittancesTable.paidOn), desc(mraTaxRemittancesTable.createdAt));
      }
      const paidTotal = remittances.reduce((sum, entry) => sum + entry.amount, 0);
      const amountDue = Math.max(0, snapshot.netVatDue);
      mraTax = {
        period: savedPeriod ? {
          id: savedPeriod.id,
          preparedBy: savedPeriod.preparedBy,
          preparedAt: formatMalawi(savedPeriod.preparedAt, { withYear: true }),
        } : null,
        remittances,
        inputVatExpenses: snapshot.inputVatRows.map((entry) => ({
          ...entry,
          expenseAmount: money(Number(entry.expenseAmount ?? 0)),
          inputVat: money(Number(entry.inputVat ?? 0)),
        })),
        paidTotal,
        amountDue,
        remaining: Math.max(0, amountDue - paidTotal),
      };
      rows = snapshot.activityRows.map((entry) => ({
        ...entry,
        unitPrice: money(Number(entry.unitPrice ?? 0)),
        taxableBase: money(Number(entry.taxableBase ?? 0)),
        outputVat: money(Number(entry.outputVat ?? 0)),
        grossSales: money(Number(entry.grossSales ?? 0)),
      }));
      summary = [
        { label: "Gross sales in period", value: money(snapshot.grossSales) },
        { label: "Recorded taxable sales base", value: money(snapshot.recordedSalesBase) },
        { label: "Recorded output VAT", value: money(snapshot.outputVat) },
        { label: "Supplier input VAT credit", value: money(snapshot.inputVatCredit) },
        { label: "Supplier tax-invoice records", value: snapshot.inputVatRows.length },
        { label: "Net VAT position before payments", value: money(snapshot.netVatDue) },
        { label: "Unclassified sales", value: money(snapshot.unclassifiedSales) },
        { label: "Guests in invoiced stays", value: snapshot.guestCount },
        { label: "Room nights", value: snapshot.roomNights },
        { label: "Sent / paid invoices", value: snapshot.invoiceCount },
        { label: "Standalone takeaway orders", value: snapshot.takeawayOrderCount },
        { label: "Recorded remittances", value: money(paidTotal) },
        { label: "Remaining recorded VAT due", value: money(mraTax.remaining) },
      ];
      columns = [
        { key: "date", label: "Date (CAT)" },
        { key: "source", label: "Source" },
        { key: "reference", label: "Invoice / order" },
        { key: "guest", label: "Guest / company" },
        { key: "phone", label: "Phone" },
        { key: "booking", label: "Booking ref." },
        { key: "room", label: "Room / service" },
        { key: "category", label: "Activity category" },
        { key: "activity", label: "Item / activity" },
        { key: "quantity", label: "Qty" },
        { key: "unitPrice", label: "Unit price (MWK)" },
        { key: "taxableBase", label: "Taxable base (MWK)" },
        { key: "outputVat", label: "Output VAT (MWK)" },
        { key: "grossSales", label: "Gross sale (MWK)" },
        { key: "taxRate", label: "Tax rate" },
        { key: "taxBasis", label: "Tax basis" },
        { key: "taxClassification", label: "Tax data" },
      ];
      breakdown = {
        title: "Sales by activity category",
        columns: [
          { key: "category", label: "Category" },
          { key: "activities", label: "Line items" },
          { key: "quantity", label: "Quantity" },
          { key: "taxableBase", label: "Taxable base (MWK)" },
          { key: "outputVat", label: "Output VAT (MWK)" },
          { key: "grossSales", label: "Gross sales (MWK)" },
        ],
        rows: snapshot.categoryRows.map((entry) => ({
          category: entry.category,
          activities: entry.activities,
          quantity: entry.quantity,
          taxableBase: money(entry.taxableBase),
          outputVat: money(entry.outputVat),
          grossSales: money(entry.grossSales),
        })),
      };
      note = "Tax-period basis: invoice issue date for sent/paid stays and order date for delivered standalone takeaway sales. Room-service orders are not counted separately because they are already included on stay invoices. Document VAT is allocated across item lines for readability; source-document totals control the reconciliation. Expense VAT is credited only when an amount and supplier tax-invoice number are recorded; records are not independently verified. Unclassified sales have incomplete tax snapshots and must be checked before filing. Net VAT excludes prior-period credits and adjustments. This is a working paper, not an MRA filing or proof of payment.";
      tableTitle = "Itemized sales activity";
      recordLabel = "activity lines";
    } else if (report === "night-audit") {
      const filtered = nightAuditEntries
        .filter((entry) => inRange(entry.auditDate, from, to) && staffMatches(entry.runBy))
        .sort((a, b) => b.auditDate.localeCompare(a.auditDate));
      rows = filtered.map((entry) => ({
        date: entry.auditDate,
        roomsSold: entry.roomsSold,
        roomsAvailable: entry.roomsAvailable,
        occupancy: `${(entry.occupancyBp / 100).toFixed(2)}%`,
        adr: money(entry.adr),
        revpar: money(entry.revpar),
        roomRevenue: money(entry.roomRevenue),
        posRevenue: money(entry.posRevenue),
        totalRevenue: money(entry.totalRevenue),
        totalExpenses: money(entry.totalExpenses),
        netProfit: money(entry.netProfit),
        runBy: entry.runBy,
      }));
      summary = [
        { label: "Audit days", value: filtered.length },
        { label: "Closed-day revenue", value: money(filtered.reduce((sum, entry) => sum + entry.totalRevenue, 0)) },
        { label: "Recorded expenses", value: money(filtered.reduce((sum, entry) => sum + entry.totalExpenses, 0)) },
        { label: "Closed-day net result", value: money(filtered.reduce((sum, entry) => sum + entry.netProfit, 0)) },
      ];
      columns = [
        { key: "date", label: "Date" },
        { key: "roomsSold", label: "Rooms sold" },
        { key: "roomsAvailable", label: "Rooms available" },
        { key: "occupancy", label: "Occupancy" },
        { key: "adr", label: "ADR" },
        { key: "revpar", label: "RevPAR" },
        { key: "roomRevenue", label: "Room revenue" },
        { key: "posRevenue", label: "POS revenue" },
        { key: "totalRevenue", label: "Total revenue" },
        { key: "totalExpenses", label: "Expenses" },
        { key: "netProfit", label: "Net result" },
        { key: "runBy", label: "Run by" },
      ];
      note = "Night-audit figures are stored closed-day values and do not change when later payments or expenses are edited. Expense entries may not include every business cost.";
      tableTitle = "Closed-day detail";
      recordLabel = "audit days";
    } else {
      const filtered = matchingActivity.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      rows = filtered.map((entry) => ({
        date: formatMalawi(entry.createdAt, { withYear: true }),
        user: entry.actorLabel ?? entry.actorEmail ?? entry.actor,
        role: entry.actorRole,
        action: entry.action,
        entity: entry.entity,
        reference: entry.reference,
        summary: entry.summary,
        ip: entry.ip,
      }));
      breakdown = activityBreakdown(filtered);
      const uniqueActions = new Set(filtered.map((entry) => entry.action)).size;
      summary = [
        { label: "Activity events", value: filtered.length },
        { label: "Active users", value: new Set(filtered.map((entry) => entry.actorId ?? entry.actorEmail ?? entry.actorLabel ?? entry.actor)).size },
        { label: "Action types", value: uniqueActions },
      ];
      columns = [
        { key: "date", label: "Date (CAT)" },
        { key: "user", label: "User" },
        { key: "role", label: "Role" },
        { key: "action", label: "Action" },
        { key: "entity", label: "Area" },
        { key: "reference", label: "Reference" },
        { key: "summary", label: "Details" },
        { key: "ip", label: "IP address" },
      ];
      note = "Activity is taken from the audit trail for the selected period. The default date range is the last seven days; choose another range to review a different week or month.";
      tableTitle = "Detailed audit activity";
      recordLabel = "audit entries";
    }

    const label = REPORT_LABELS[report];
    const rangeLabel = `${reportFrom ?? "Any date"} to ${reportTo ?? "Any date"}`;
    const payload = {
      report,
      label,
      from: reportFrom,
      to: reportTo,
      user: report === "mra-vat" ? null : selectedStaff ? { id: selectedStaff.id, name: selectedStaff.name, staffCode: selectedStaff.staffCode } : null,
      staff,
      summary,
      columns,
      rows,
      breakdown,
      note,
      tableTitle,
      recordLabel,
      mraTax,
    };
    if (format === "json") return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });

    const summaryHtml = summary
      .map((item) => `<div class="metric"><strong>${escapeHtml(item.value)}</strong><span>${escapeHtml(item.label)}</span></div>`)
      .join("");
    const renderTable = (tableColumns: ReportColumn[], tableRows: ReportRow[]) => {
      const header = tableColumns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("");
      const body = tableRows.length
        ? tableRows.map((row) => `<tr>${tableColumns.map((column) => `<td>${escapeHtml(row[column.key])}</td>`).join("")}</tr>`).join("")
        : `<tr><td class="empty" colspan="${tableColumns.length}">No records match this report period.</td></tr>`;
      return `<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>`;
    };
    const breakdownHtml = breakdown
      ? `<section class="table-section"><h2>${escapeHtml(breakdown.title)}</h2>${renderTable(breakdown.columns, breakdown.rows)}</section>`
      : "";
    const remittancesHtml = mraTax
      ? `<section class="table-section"><h2>MRA remittance record</h2>${mraTax.period
        ? `<p>Working paper prepared by ${escapeHtml(mraTax.period.preparedBy)} on ${escapeHtml(mraTax.period.preparedAt)} CAT. Remaining recorded VAT due: ${escapeHtml(money(mraTax.remaining))}.</p>`
        : "<p>No saved period or payment record has been prepared for this date range.</p>"}${renderTable(
          [
            { key: "paidOn", label: "Paid date" },
            { key: "amount", label: "Amount (MWK)" },
            { key: "paymentReference", label: "Reference" },
            { key: "method", label: "Method" },
            { key: "recordedBy", label: "Recorded by" },
            { key: "note", label: "Note" },
          ],
          mraTax.remittances.map((entry) => ({ ...entry, amount: money(entry.amount) })),
        )}</section>`
      : "";
    const inputVatHtml = mraTax
      ? `<section class="table-section"><h2>Supplier input-VAT support</h2>${renderTable(
        [
          { key: "date", label: "Spent date" },
          { key: "category", label: "Expense category" },
          { key: "description", label: "Description" },
          { key: "supplier", label: "Supplier" },
          { key: "taxInvoice", label: "Supplier tax-invoice no." },
          { key: "expenseAmount", label: "Expense amount" },
          { key: "inputVat", label: "Input VAT claimed" },
        ],
        mraTax.inputVatExpenses,
      )}</section>`
      : "";
    const staffLabel = payload.user
      ? `${payload.user.staffCode} — ${payload.user.name}`
      : "All users";
    const document = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>Sunrise Motel — ${escapeHtml(label)}</title>
    <style>
      :root{color-scheme:light;--ink:#24241f;--muted:#6f756d;--line:#dfe5dd;--sage:#eef3ec;--orange:#e88624}
      *{box-sizing:border-box}
      body{margin:28px auto;max-width:1200px;padding:0 28px;color:var(--ink);font:12px/1.5 Arial,Helvetica,sans-serif}
      .no-print{display:flex;justify-content:flex-end;margin-bottom:18px}
      .no-print button{border:0;border-radius:8px;background:#263a2b;color:#fff;padding:10px 16px;font:600 12px Arial,sans-serif;cursor:pointer}
      .report-header{display:flex;align-items:center;justify-content:space-between;gap:22px;padding:0 0 18px;border-bottom:2px solid var(--orange)}
      .brand{display:flex;align-items:center;gap:14px;min-width:0}
      .brand img{width:58px;height:70px;object-fit:contain}
      .brand-label{margin:0 0 3px;color:var(--muted);font-size:9px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
      h1{margin:0;font-size:24px;line-height:1.2}
      h2{margin:24px 0 10px;font-size:15px}
      .meta{display:grid;gap:4px;text-align:right;color:var(--muted);font-size:10px}
      .meta strong{color:var(--ink)}
      .metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px;margin:18px 0}
      .metric{min-height:66px;padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:var(--sage)}
      .metric strong,.metric span{display:block}
      .metric strong{font-size:15px;line-height:1.3}
      .metric span{margin-top:5px;color:var(--muted);font-size:9px}
      .note{margin:14px 0;padding:11px 13px;border-left:3px solid var(--orange);background:#fbf6ee;color:#514a40}
      .report-meta{margin:14px 0;color:var(--muted);font-size:10px}
      .table-section{margin:20px 0}
      table{width:100%;border-collapse:collapse;font-size:9px;table-layout:auto}
      th,td{padding:7px 8px;border:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:anywhere}
      th{background:#f0f3ef;color:#3e493e;font-size:8px;letter-spacing:.04em;text-transform:uppercase}
      tbody tr:nth-child(even){background:#fafbf9}
      tr{break-inside:avoid}
      .empty{text-align:center;color:var(--muted);padding:18px}
      .report-footer{margin-top:22px;padding-top:10px;border-top:1px solid var(--line);color:var(--muted);font-size:9px}
      @page{size:A4 landscape;margin:12mm}
      @media print{
        body{max-width:none;margin:0;padding:0;font-size:10px}
        .no-print{display:none}
        .report-header{break-inside:avoid}
        .metrics{grid-template-columns:repeat(4,minmax(0,1fr))}
        thead{display:table-header-group}
        .table-section{break-inside:auto}
        th,td{padding:5px 6px}
        .report-footer{position:fixed;bottom:-7mm;left:0;right:0;margin:0}
      }
      @media screen and (max-width:700px){
        body{margin:14px auto;padding:0 14px}
        .report-header{align-items:flex-start;flex-direction:column}
        .meta{text-align:left}
        h1{font-size:20px}
      }
    </style>
  </head>
  <body>
    <div class="no-print"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
    <header class="report-header">
      <div class="brand">
        <img src="/images/sunrise-logo.svg" alt="Sunrise Motel logo">
        <div><p class="brand-label">Management report</p><h1>${escapeHtml(label)}</h1></div>
      </div>
      <div class="meta">
        <span><strong>Period:</strong> ${escapeHtml(rangeLabel)}</span>
        <span><strong>Staff:</strong> ${escapeHtml(staffLabel)}</span>
        <span><strong>Generated:</strong> ${escapeHtml(formatMalawi(new Date(), { withYear: true }))} CAT</span>
      </div>
    </header>
    <div class="metrics">${summaryHtml}</div>
    <p class="note">${escapeHtml(note)}</p>
    ${breakdownHtml}
    ${inputVatHtml}
    ${remittancesHtml}
    <section class="table-section"><h2>${escapeHtml(tableTitle)} <small>(${rows.length} ${escapeHtml(recordLabel)})</small></h2>${renderTable(columns, rows)}</section>
    <footer class="report-footer">Sunrise Motel · Confidential management information · Generated in Malawi time (CAT)</footer>
  </body>
</html>`;
    return new Response(document, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Disposition": `inline; filename="sunrise-${report}-${from ?? "all"}-${to ?? "all"}.html"`,
      },
    });
  } catch (error) {
    console.error("Admin report failed", error);
    return NextResponse.json({ error: "Could not build this report." }, { status: 500 });
  }
}
