"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Loader2, Printer, RefreshCw } from "lucide-react";
import { adminFetch } from "@/lib/admin-action-client";
import { malawiDatePart } from "@/lib/time";

export type AdminReportType =
  | "overview"
  | "bookings"
  | "expenses"
  | "customer-balances"
  | "mra-vat"
  | "night-audit"
  | "user-activity";

type DatePreset = "last-7" | "this-week" | "this-month" | "last-30" | "all" | "custom";
type ReportColumn = { key: string; label: string };
type ReportRow = Record<string, string | number | null>;
type ReportBreakdown = { title: string; columns: ReportColumn[]; rows: ReportRow[] };
type MraTaxData = {
  period: { id: string; preparedBy: string; preparedAt: string } | null;
  remittances: { paidOn: string; amount: number; paymentReference: string; method: string; recordedBy: string; note: string | null }[];
  inputVatExpenses: ReportRow[];
  paidTotal: number;
  amountDue: number;
  remaining: number;
};
type ReportData = {
  label: string;
  staff: { id: string; staffCode: string; name: string }[];
  summary: { label: string; value: string | number }[];
  columns: ReportColumn[];
  rows: ReportRow[];
  breakdown: ReportBreakdown | null;
  note: string;
  tableTitle: string;
  recordLabel: string;
  mraTax?: MraTaxData | null;
};

const REPORTS: { id: AdminReportType; label: string; description: string }[] = [
  { id: "overview", label: "Weekly management summary", description: "A daily view of bookings, billed sales, receipts, expenses, cash movement, and staff activity." },
  { id: "bookings", label: "Sales & payments", description: "Invoices, estimates, verified receipts, and current invoice balances." },
  { id: "expenses", label: "Expense ledger", description: "Recorded expenses by the date they were spent, category, method, and payee." },
  { id: "customer-balances", label: "Customer balances", description: "Current open invoice balances grouped by guest phone number." },
  { id: "mra-vat", label: "MRA / VAT working paper", description: "Date-bounded invoiced stays and delivered takeaway sales, itemized VAT, input credits, and recorded payments." },
  { id: "user-activity", label: "User activity", description: "A weekly user summary followed by the detailed audit trail." },
  { id: "night-audit", label: "Night audit", description: "Stored daily occupancy, revenue, expense, and net figures." },
];

function addDays(date: string, offset: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
}

function dateRangeForPreset(preset: DatePreset) {
  const today = malawiDatePart();
  if (preset === "all") return { from: "", to: "" };
  if (preset === "this-month") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === "this-week") {
    const weekday = new Date(`${today}T12:00:00+02:00`).getUTCDay();
    const daysSinceMonday = (weekday + 6) % 7;
    return { from: addDays(today, -daysSinceMonday), to: today };
  }
  if (preset === "last-30") return { from: addDays(today, -29), to: today };
  if (preset === "last-7") return { from: addDays(today, -6), to: today };
  return { from: "", to: "" };
}

export function AdminReports({
  report,
  onReportChange,
}: {
  report: AdminReportType;
  onReportChange: (report: AdminReportType) => void;
}) {
  const initialPreset: DatePreset = report === "customer-balances" ? "all" : "last-7";
  const initialRange = dateRangeForPreset(initialPreset);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [datePreset, setDatePreset] = useState<DatePreset>(initialPreset);
  const [rangeExplicit, setRangeExplicit] = useState(false);
  const [userId, setUserId] = useState("");
  const [data, setData] = useState<ReportData | null>(null);
  const [loadedQuery, setLoadedQuery] = useState("");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    paidOn: malawiDatePart(),
    paymentReference: "",
    method: "bank",
    note: "",
  });

  const applyPreset = (preset: DatePreset, explicit = true) => {
    setDatePreset(preset);
    setRangeExplicit(explicit);
    if (preset === "custom") return;
    const range = dateRangeForPreset(preset);
    setFrom(range.from);
    setTo(range.to);
  };

  const showAllBalanceDates = report === "customer-balances" && !rangeExplicit;
  const visibleFrom = showAllBalanceDates ? "" : from;
  const visibleTo = showAllBalanceDates ? "" : to;
  const visiblePreset = showAllBalanceDates ? "all" : datePreset;

  const params = useMemo(() => {
    const query = new URLSearchParams({ report, format: "json" });
    if (visibleFrom) query.set("from", visibleFrom);
    if (visibleTo) query.set("to", visibleTo);
    if (userId) query.set("user", userId);
    return query;
  }, [report, userId, visibleFrom, visibleTo]);
  const queryString = params.toString();
  const loadedKey = `${queryString}:${reloadToken}`;
  const loading = loadedQuery !== loadedKey;

  useEffect(() => {
    const controller = new AbortController();
    void adminFetch(`/api/admin/reports?${queryString}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load this report.");
        setData(result as ReportData);
        setError("");
        setLoadedQuery(loadedKey);
      })
      .catch((loadError: unknown) => {
        if (loadError instanceof DOMException && loadError.name === "AbortError") return;
        setError(loadError instanceof Error ? loadError.message : "Could not load this report.");
        setData(null);
        setLoadedQuery(loadedKey);
      });
    return () => controller.abort();
  }, [queryString, loadedKey]);

  const exportUrl = () => {
    const query = new URLSearchParams(params);
    query.set("format", "pdf");
    return `/api/admin/reports?${query.toString()}`;
  };

  const renderTable = (title: string, columns: ReportColumn[], rows: ReportRow[]) => (
    <div className="report-explorer-table-section" key={title}>
      <h3>{title}</h3>
      <div className="report-explorer-table-wrap">
        {rows.length ? (
          <table className="report-explorer-table" aria-label={title}>
            <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => (
              <tr key={`${String(row.reference ?? row.customer ?? row.invoice ?? row.date ?? index)}-${index}`}>
                {columns.map((column) => <td key={column.key}>{row[column.key] ?? "—"}</td>)}
              </tr>
            ))}</tbody>
          </table>
        ) : <div className="empty-state"><p>No records match these filters.</p></div>}
      </div>
    </div>
  );

  const periodLabel = visibleFrom || visibleTo ? `${visibleFrom || "Any date"} to ${visibleTo || "Any date"}` : "All dates";
  const displayedCount = data?.rows.length ?? 0;
  const displayedUnit = data?.recordLabel ?? "records";
  const mraPeriod = data?.mraTax;

  const prepareMraPeriod = async () => {
    if (!visibleFrom || !visibleTo) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      const response = await adminFetch("/api/admin/mra-tax-periods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: visibleFrom, to: visibleTo }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the MRA/VAT working paper.");
      setActionNotice("The MRA/VAT working paper was saved for this exact date range.");
      setReloadToken((value) => value + 1);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Could not save the MRA/VAT working paper.");
    } finally {
      setActionBusy(false);
    }
  };

  const recordRemittance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!mraPeriod?.period) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      const response = await adminFetch(`/api/admin/mra-tax-periods/${encodeURIComponent(mraPeriod.period.id)}/remittances`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...paymentForm, amount: Number(paymentForm.amount) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not record the MRA payment.");
      setPaymentForm({ ...paymentForm, amount: "", paymentReference: "", note: "" });
      setActionNotice("The MRA remittance was recorded against this saved date range.");
      setReloadToken((value) => value + 1);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Could not record the MRA payment.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <section className="admin-content-section admin-reports-page">
      <div className="section-toolbar">
        <div className="toolbar-info">
          <span className="admin-dashboard-eyebrow">OPERATIONS &amp; FINANCE</span>
          <h2>Management reports</h2>
          <p>Review sales, expenses, balances, staff activity, and the MRA/VAT working paper. Reports can be printed or saved as a branded PDF.</p>
        </div>
      </div>
      <div className="report-explorer-controls">
        <label>Report
          <select value={report} onChange={(event) => {
            const nextReport = event.target.value as AdminReportType;
            if (nextReport === "mra-vat") setUserId("");
            onReportChange(nextReport);
          }}>
            {REPORTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <small>{REPORTS.find((item) => item.id === report)?.description}</small>
        </label>
        <label>Date range
          <select value={visiblePreset} onChange={(event) => applyPreset(event.target.value as DatePreset)}>
            <option value="last-7">Last 7 days</option>
            <option value="this-week">This week</option>
            <option value="this-month">This month</option>
            <option value="last-30">Last 30 days</option>
            <option value="all">All dates</option>
            <option value="custom">Custom range</option>
          </select>
          <small>{report === "customer-balances" ? "Defaults to all invoice dates; balances are current." : "Weekly is the default reporting period."}</small>
        </label>
        <label>From date<input type="date" value={visibleFrom} max={visibleTo || undefined} onChange={(event) => { setRangeExplicit(true); setDatePreset("custom"); setFrom(event.target.value); }} /></label>
        <label>To date<input type="date" value={visibleTo} min={visibleFrom || undefined} onChange={(event) => { setRangeExplicit(true); setDatePreset("custom"); setTo(event.target.value); }} /></label>
        <label>Staff user
          <select value={userId} disabled={report === "mra-vat"} onChange={(event) => setUserId(event.target.value)}>
            <option value="">All users</option>
            {(data?.staff ?? []).map((staff) => <option key={staff.id} value={staff.id}>{staff.staffCode} — {staff.name}</option>)}
          </select>
          <small>{report === "mra-vat" ? "Tax reports cover the whole business and cannot be filtered by staff." : "Filter staff activity and assigned records."}</small>
        </label>
        <button
          type="button"
          className="admin-btn admin-btn-secondary"
          onClick={() => { applyPreset(report === "customer-balances" ? "all" : "last-7", false); setUserId(""); }}
        >
          <RefreshCw size={14} /> Reset filters
        </button>
      </div>

      {error && !loading && <p className="report-explorer-error" role="alert">{error}</p>}
      {loading && <p className="report-explorer-loading"><Loader2 size={16} className="report-explorer-spin" /> Updating report…</p>}
      {data && !loading && (
        <>
          <div className="report-explorer-summary">
            {data.summary.map((metric) => <div key={metric.label}><strong>{metric.value}</strong><span>{metric.label}</span></div>)}
          </div>
          {data.note && <p className="report-explorer-note">{data.note}</p>}
            {report === "mra-vat" && (
              <div className="mra-period-panel">
                <div className="mra-period-heading">
                  <div>
                    <h3>MRA period &amp; payment record</h3>
                    <p>{mraPeriod?.period
                      ? `Saved by ${mraPeriod.period.preparedBy} · ${mraPeriod.period.preparedAt} CAT`
                      : "This is a live working view. Save the period snapshot before recording a payment."}</p>
                  </div>
                  <button
                    type="button"
                    className="admin-btn admin-btn-secondary"
                    onClick={() => void prepareMraPeriod()}
                    disabled={actionBusy || !visibleFrom || !visibleTo || Boolean(mraPeriod?.remittances.length)}
                  >
                    {actionBusy ? <Loader2 size={14} className="report-explorer-spin" /> : <RefreshCw size={14} />}
                    {mraPeriod?.remittances.length ? "Payment recorded · snapshot locked" : mraPeriod?.period ? "Refresh saved working paper" : "Prepare and save period"}
                  </button>
                </div>
                {actionError && <p className="mra-action-error" role="alert">{actionError}</p>}
                {actionNotice && <p className="mra-action-notice" role="status">{actionNotice}</p>}
                {!visibleFrom || !visibleTo ? <p className="mra-action-error">Select both a start and end date before preparing or recording a tax period.</p> : null}
                {mraPeriod?.inputVatExpenses.length ? renderTable("Supplier input-VAT support", [
                  { key: "date", label: "Spent date" },
                  { key: "category", label: "Expense category" },
                  { key: "description", label: "Description" },
                  { key: "supplier", label: "Supplier" },
                  { key: "taxInvoice", label: "Supplier tax-invoice no." },
                  { key: "expenseAmount", label: "Expense amount" },
                  { key: "inputVat", label: "Input VAT claimed" },
                ], mraPeriod.inputVatExpenses) : null}
                {mraPeriod?.period && (
                  <>
                    <p className="mra-payment-balance">
                      Recorded payments: <strong>MWK {mraPeriod.paidTotal.toLocaleString("en-US")}</strong>
                      {" · "}Remaining recorded VAT due: <strong>MWK {mraPeriod.remaining.toLocaleString("en-US")}</strong>
                    </p>
                    {mraPeriod.remaining > 0 && (
                      <form className="mra-payment-form" onSubmit={recordRemittance}>
                        <label>Payment amount (MWK)<input type="number" min="1" max={mraPeriod.remaining} step="1" required value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} /></label>
                        <label>Paid on<input type="date" max={malawiDatePart()} required value={paymentForm.paidOn} onChange={(event) => setPaymentForm({ ...paymentForm, paidOn: event.target.value })} /></label>
                        <label>Payment reference<input required maxLength={96} value={paymentForm.paymentReference} onChange={(event) => setPaymentForm({ ...paymentForm, paymentReference: event.target.value })} placeholder="Receipt / bank reference" /></label>
                        <label>Method<select value={paymentForm.method} onChange={(event) => setPaymentForm({ ...paymentForm, method: event.target.value })}>
                          <option value="bank">Bank</option><option value="cash">Cash</option><option value="m_pesa">M-Pesa</option><option value="airtel_money">Airtel Money</option><option value="card">Card</option><option value="other">Other</option>
                        </select></label>
                        <label className="mra-payment-note">Note (optional)<input maxLength={500} value={paymentForm.note} onChange={(event) => setPaymentForm({ ...paymentForm, note: event.target.value })} /></label>
                        <button type="submit" className="admin-btn admin-btn-primary" disabled={actionBusy || !paymentForm.amount || Number(paymentForm.amount) > mraPeriod.remaining}>
                          {actionBusy ? <Loader2 size={14} className="report-explorer-spin" /> : null} Record payment
                        </button>
                      </form>
                    )}
                    {mraPeriod.remittances.length > 0 && renderTable("Recorded MRA remittances", [
                      { key: "paidOn", label: "Paid date" },
                      { key: "amount", label: "Amount (MWK)" },
                      { key: "paymentReference", label: "Reference" },
                      { key: "method", label: "Method" },
                      { key: "recordedBy", label: "Recorded by" },
                      { key: "note", label: "Note" },
                    ], mraPeriod.remittances.map((entry) => ({ ...entry, amount: `MWK ${entry.amount.toLocaleString("en-US")}` })))}
                  </>
                )}
                <small className="mra-payment-disclaimer">Payment entries are an internal record only; verify the official MRA receipt and filing outside this system.</small>
              </div>
            )}
          <div className="report-explorer-toolbar">
            <span>{displayedCount} {displayedUnit} · {periodLabel}{report === "mra-vat" ? " · Whole-business tax period" : userId ? " · Selected staff member" : " · All users"}</span>
            <div>
              <a className="admin-btn admin-btn-primary" href={exportUrl()} target="_blank" rel="noreferrer"><Printer size={14} /> Print / Save as PDF</a>
            </div>
          </div>
          {data.breakdown && renderTable(data.breakdown.title, data.breakdown.columns, data.breakdown.rows)}
          {renderTable(data.tableTitle || data.label, data.columns, data.rows)}
        </>
      )}
      <style jsx>{`
        .report-explorer-controls { display: grid; grid-template-columns: minmax(180px, 1.25fr) repeat(2, minmax(130px, .8fr)) minmax(180px, 1fr) minmax(180px, 1fr) auto; gap: 12px; align-items: end; padding: 17px; border: 1px solid #e9e3dc; border-radius: 16px; background: #fff; }
        .report-explorer-controls label { display: grid; gap: 6px; color: #554d45; font-size: 12px; font-weight: 700; }
        .report-explorer-controls select, .report-explorer-controls input { box-sizing: border-box; width: 100%; min-height: 40px; padding: 8px 10px; border: 1px solid #ded7ce; border-radius: 9px; background: white; color: #28231e; font: inherit; font-weight: 400; }
        .report-explorer-controls small { min-height: 27px; color: #81786f; font-size: 10px; font-weight: 400; line-height: 1.35; }
        .report-explorer-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 11px; margin: 16px 0; }
        .report-explorer-summary > div { display: grid; gap: 6px; padding: 15px; border: 1px solid #e9e3dc; border-radius: 13px; background: #fff; }
        .report-explorer-summary strong { color: #2c2722; font: 600 20px Georgia, serif; overflow-wrap: anywhere; }
        .report-explorer-summary span { color: #766e65; font-size: 11px; line-height: 1.4; }
        .report-explorer-note { padding: 11px 13px; border-radius: 10px; background: #fbf5ec; color: #65594b; font-size: 12px; line-height: 1.5; }
        .report-explorer-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 14px 0 10px; color: #766e65; font-size: 12px; }
        .report-explorer-toolbar > div { display: flex; flex-wrap: wrap; gap: 8px; }
        .report-explorer-table-section { margin-top: 20px; }
        .report-explorer-table-section h3 { margin: 0 0 9px; color: #39332e; font-size: 15px; }
        .report-explorer-table-wrap { overflow: auto; border: 1px solid #e9e3dc; border-radius: 13px; background: white; }
        .report-explorer-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .report-explorer-table th, .report-explorer-table td { padding: 10px 11px; border-bottom: 1px solid #eee9e3; text-align: left; vertical-align: top; white-space: nowrap; }
        .report-explorer-table th { position: sticky; top: 0; background: #f8f5f0; color: #514941; font-size: 10px; letter-spacing: .04em; text-transform: uppercase; }
        .report-explorer-table td { color: #39332e; }
        .report-explorer-error { color: #8c2d20; }
        .report-explorer-loading { display: flex; align-items: center; gap: 8px; color: #766e65; font-size: 13px; }
        .mra-period-panel { margin: 16px 0; padding: 16px; border: 1px solid #e9e3dc; border-radius: 14px; background: #fff; }
        .mra-period-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; }
        .mra-period-heading h3 { margin: 0; font-size: 15px; color: #39332e; }
        .mra-period-heading p, .mra-payment-balance { color: #766e65; font-size: 12px; line-height: 1.5; }
        .mra-payment-balance { padding: 10px 12px; border-radius: 9px; background: #f8f5f0; }
        .mra-payment-form { display: grid; grid-template-columns: repeat(3, minmax(150px, 1fr)); gap: 11px; align-items: end; }
        .mra-payment-form label { display: grid; gap: 6px; color: #554d45; font-size: 11px; font-weight: 700; }
        .mra-payment-form input, .mra-payment-form select { box-sizing: border-box; width: 100%; min-height: 39px; padding: 8px 10px; border: 1px solid #ded7ce; border-radius: 9px; background: white; color: #28231e; font: inherit; font-weight: 400; }
        .mra-payment-note { grid-column: span 2; }
        .mra-action-error { color: #8c2d20; font-size: 12px; }
        .mra-action-notice { color: #2f6844; font-size: 12px; }
        .mra-payment-disclaimer { display: block; margin-top: 11px; color: #81786f; font-size: 10px; }
        .report-explorer-spin { animation: report-spin 1s linear infinite; }
        @keyframes report-spin { to { transform: rotate(360deg); } }
        @media (max-width: 1200px) { .report-explorer-controls { grid-template-columns: repeat(3, minmax(160px, 1fr)); } }
        @media (max-width: 760px) { .report-explorer-controls { grid-template-columns: 1fr 1fr; } .report-explorer-controls .admin-btn { justify-self: start; } .mra-payment-form { grid-template-columns: 1fr 1fr; } }
        @media (max-width: 560px) { .report-explorer-controls { grid-template-columns: 1fr; } .report-explorer-toolbar { align-items: flex-start; flex-direction: column; } .mra-period-heading { flex-direction: column; } .mra-payment-form { grid-template-columns: 1fr; } .mra-payment-note { grid-column: auto; } }
      `}</style>
    </section>
  );
}
