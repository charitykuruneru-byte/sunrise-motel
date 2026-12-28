"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Download, Eye, FileText, Loader2, Mail, RefreshCw, X } from "lucide-react";
import Image from "next/image";
import { adminFetch } from "@/lib/admin-action-client";
import { createManagementReportPdf, type ManagementPdfSection } from "@/lib/management-report-pdf";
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
export type ReportColumn = { key: string; label: string };
export type ReportRow = Record<string, string | number | null>;
export type ReportBreakdown = { title: string; columns: ReportColumn[]; rows: ReportRow[] };
export type MraTaxData = {
  period: { id: string; preparedBy: string; preparedAt: string } | null;
  remittances: { paidOn: string; amount: number; paymentReference: string; method: string; recordedBy: string; note: string | null }[];
  inputVatExpenses: ReportRow[];
  paidTotal: number;
  amountDue: number;
  remaining: number;
};
export type ReportData = {
  report: AdminReportType;
  label: string;
  from: string | null;
  to: string | null;
  user: { id: string; staffCode: string; name: string } | null;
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
  { id: "overview", label: "Weekly management summary", description: "Room and corporate activity alongside separate food/bar sales, receipts, family use, shift expenses, and declared receipt totals." },
  { id: "bookings", label: "Sales & payments", description: "Invoices, estimates, verified receipts, and current invoice balances." },
  { id: "expenses", label: "Expense ledger", description: "Motel and shift expenses, payment method, staff responsible, and approval status." },
  { id: "customer-balances", label: "Customer balances", description: "Issued, unpaid invoice balances grouped by billing email." },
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

function reportNoteItems(note: string) {
  return note.match(/[^.!?]+[.!?]*/g)?.map((item) => item.trim()).filter(Boolean) ?? [];
}

export function AdminReports({
  report,
  onReportChange,
  canEmailReports,
}: {
  report: AdminReportType;
  onReportChange: (report: AdminReportType) => void;
  canEmailReports: boolean;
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
  const [previewOpen, setPreviewOpen] = useState(false);
  const [emailConfirmOpen, setEmailConfirmOpen] = useState(false);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [deliveryError, setDeliveryError] = useState("");
  const [deliveryNotice, setDeliveryNotice] = useState("");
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
    let active = true;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 20_000);
    setError("");
    void adminFetch(`/api/admin/reports?${queryString}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load this report.");
        if (!active) return;
        setData(result as ReportData);
        setLoadedQuery(loadedKey);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        const message = timedOut
          ? "This report took too long to load. Check your connection and try again."
          : loadError instanceof Error
            ? loadError.message
            : "Could not load this report.";
        setError(message);
        setData(null);
        setLoadedQuery(loadedKey);
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [queryString, loadedKey]);

  const renderTable = (title: string, columns: ReportColumn[], rows: ReportRow[], preview = false) => (
    <div className={preview ? "report-explorer-table-section report-preview-table-section" : "report-explorer-table-section"} key={`${title}-${preview ? "preview" : "page"}`}>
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
        ) : (
          <div className="report-empty-state">
            <FileText size={22} aria-hidden="true" />
            <strong>No matching records</strong>
            <p>There is nothing to show for this section with the current report filters. Try a wider date range or clear the staff filter.</p>
          </div>
        )}
      </div>
    </div>
  );

  const periodLabel = visibleFrom || visibleTo ? `${visibleFrom || "Any date"} to ${visibleTo || "Any date"}` : "All dates";
  const displayedCount = data?.rows.length ?? 0;
  const displayedUnit = data?.recordLabel ?? "records";
  const mraPeriod = data?.mraTax;
  const reportSections = useMemo<ManagementPdfSection[]>(() => {
    if (!data) return [];
    const sections: ManagementPdfSection[] = [];
    if (data.breakdown) {
      sections.push({ title: data.breakdown.title, columns: data.breakdown.columns, rows: data.breakdown.rows });
    }
    if (report === "mra-vat" && data.mraTax) {
      sections.push({
        title: "Supplier input-VAT support",
        columns: [
          { key: "date", label: "Spent date" },
          { key: "category", label: "Expense category" },
          { key: "description", label: "Description" },
          { key: "supplier", label: "Supplier" },
          { key: "taxInvoice", label: "Supplier tax-invoice no." },
          { key: "expenseAmount", label: "Expense amount" },
          { key: "inputVat", label: "Input VAT claimed" },
        ],
        rows: data.mraTax.inputVatExpenses,
      });
      sections.push({
        title: "Recorded MRA remittances",
        columns: [
          { key: "paidOn", label: "Paid date" },
          { key: "amount", label: "Amount (MWK)" },
          { key: "paymentReference", label: "Reference" },
          { key: "method", label: "Method" },
          { key: "recordedBy", label: "Recorded by" },
          { key: "note", label: "Note" },
        ],
        rows: data.mraTax.remittances.map((entry) => ({ ...entry, amount: `MWK ${entry.amount.toLocaleString("en-US")}` })),
      });
    }
    if (report === "overview") {
      const dailyGroups = [
        {
          title: "Reservations & room billing",
          keys: ["date", "bookings", "invoices", "billed", "receipts"],
        },
        {
          title: "Food, bar & customer charges",
          keys: ["date", "foodSales", "barSales", "familyCharges", "creditSales", "hospitalityReceipts"],
        },
        {
          title: "Reconciliation & accountability",
          keys: ["date", "expenses", "hospitalityExpenses", "combinedMovement", "mraReceipts", "cashBookReceipts", "activity"],
        },
      ];
      for (const group of dailyGroups) {
        sections.push({
          title: group.title,
          columns: data.columns.filter((column) => group.keys.includes(column.key)),
          rows: data.rows,
        });
      }
    } else {
      sections.push({
        title: data.tableTitle || data.label,
        columns: data.columns,
        rows: data.rows,
      });
    }
    return sections;
  }, [data, report]);

  const reportPdf = async () => {
    if (!data) throw new Error("Wait for the report to finish loading.");
    const generatedAt = new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Blantyre",
    }).format(new Date());
    const bytes = await createManagementReportPdf({
      title: data.label,
      period: periodLabel,
      staff: data.user ? `${data.user.staffCode} — ${data.user.name}` : "All users",
      generatedAt,
      summary: data.summary,
      note: data.note,
      sections: reportSections,
    });
    return bytes;
  };

  const downloadReport = async () => {
    setDeliveryError("");
    setDeliveryNotice("");
    setDeliveryBusy(true);
    try {
      const bytes = await reportPdf();
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      const blob = new Blob([buffer], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `sunrise-${report}-${visibleFrom || "all"}-${visibleTo || "all"}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDeliveryNotice("Your branded report PDF has been downloaded.");
    } catch (caught) {
      setDeliveryError(caught instanceof Error ? caught.message : "Could not create the report PDF.");
    } finally {
      setDeliveryBusy(false);
    }
  };

  const emailReport = async () => {
    setDeliveryError("");
    setDeliveryNotice("");
    setDeliveryBusy(true);
    try {
      const bytes = await reportPdf();
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      const response = await adminFetch("/api/admin/reports/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report,
          from: visibleFrom,
          to: visibleTo,
          pdfBase64: btoa(binary),
        }),
      });
      const result = await response.json() as { error?: string; recipientCount?: number };
      if (!response.ok) throw new Error(result.error || "Could not email this report.");
      setDeliveryNotice(`Report emailed to ${result.recipientCount ?? 0} active administrators.`);
      setEmailConfirmOpen(false);
    } catch (caught) {
      setDeliveryError(caught instanceof Error ? caught.message : "Could not email this report.");
    } finally {
      setDeliveryBusy(false);
    }
  };

  useEffect(() => {
    if (!previewOpen && !emailConfirmOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deliveryBusy) {
        setPreviewOpen(false);
        setEmailConfirmOpen(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [deliveryBusy, emailConfirmOpen, previewOpen]);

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
          <p>Clear, date-based summaries for motel operations, finance, and hospitality closeouts.</p>
        </div>
        <div className="report-header-actions">
          <button type="button" className="admin-btn admin-btn-secondary" onClick={() => { setDeliveryError(""); setPreviewOpen(true); }} disabled={!data || loading || deliveryBusy}>
            <Eye size={15} /> Preview report
          </button>
          <button type="button" className="admin-btn admin-btn-secondary" onClick={() => void downloadReport()} disabled={!data || loading || deliveryBusy}>
            {deliveryBusy && !emailConfirmOpen ? <Loader2 size={15} className="report-explorer-spin" /> : <Download size={15} />}
            Download PDF
          </button>
          {canEmailReports && (
            <button type="button" className="admin-btn admin-btn-primary" onClick={() => { setDeliveryError(""); setDeliveryNotice(""); setEmailConfirmOpen(true); }} disabled={!data || loading || deliveryBusy}>
              <Mail size={15} /> Email administrators
            </button>
          )}
        </div>
      </div>
      <div className="report-filter-panel">
        <div className="report-filter-heading">
          <div>
            <h3>Choose a report and period</h3>
            <p>Filters update the figures and records together.</p>
          </div>
          <span className="report-period-chip">{periodLabel}</span>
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
      </div>

      {error && !loading && (
        <div className="report-explorer-error" role="alert">
          <span>{error}</span>
          <button type="button" className="admin-btn admin-btn-secondary" onClick={() => setReloadToken((value) => value + 1)}>
            <RefreshCw size={14} /> Retry report
          </button>
        </div>
      )}
      {loading && <p className="report-explorer-loading"><Loader2 size={16} className="report-explorer-spin" /> Updating report…</p>}
      {deliveryError && <p className="report-delivery-message is-error" role="alert">{deliveryError}</p>}
      {deliveryNotice && <p className="report-delivery-message is-success" role="status">{deliveryNotice}</p>}
      {data && !loading && (
        <>
          <section className="report-key-figures" aria-label="Report key figures">
            <div className="report-subsection-heading">
              <div><h3>Key figures</h3><p>{data.label} · {periodLabel}</p></div>
              <span>{displayedCount} {displayedUnit}</span>
            </div>
            <div className="report-explorer-summary">
              {data.summary.slice(0, 4).map((metric) => <div key={metric.label}><strong>{metric.value}</strong><span>{metric.label}</span></div>)}
            </div>
            {data.summary.length > 4 && (
              <details className="report-more-figures">
                <summary>Additional indicators <span>{data.summary.length - 4}</span></summary>
                <dl className="report-indicator-list">
                  {data.summary.slice(4).map((metric) => (
                    <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>
                  ))}
                </dl>
              </details>
            )}
          </section>
          {data.note && (
            <aside className="report-explorer-note">
              <strong>How to read this report</strong>
              <ul>{reportNoteItems(data.note).map((item) => <li key={item}>{item}</li>)}</ul>
            </aside>
          )}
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
                  </>
                )}
                <small className="mra-payment-disclaimer">Payment entries are an internal record only; verify the official MRA receipt and filing outside this system.</small>
              </div>
            )}
          <div className="report-explorer-toolbar">
            <span>{displayedCount} {displayedUnit} · {periodLabel}{report === "mra-vat" ? " · Whole-business tax period" : userId ? " · Selected staff member" : " · All users"}</span>
          </div>
          <div className="report-record-sections">
            {reportSections.map((section) => renderTable(section.title, section.columns, section.rows))}
          </div>
        </>
      )}
      {previewOpen && data && !loading && (
        <div className="report-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewOpen(false); }}>
          <section className="report-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="report-preview-title">
            <div className="report-dialog-toolbar">
              <div><strong>Report preview</strong><span>Review the branded layout before downloading or emailing.</span></div>
              <div>
                <button type="button" className="admin-btn admin-btn-secondary" onClick={() => void downloadReport()} disabled={deliveryBusy}>
                  <Download size={14} /> Download PDF
                </button>
                <button type="button" className="report-dialog-close" onClick={() => setPreviewOpen(false)} aria-label="Close preview"><X size={18} /></button>
              </div>
            </div>
            <div className="report-preview-scroll">
              {deliveryError && <p className="report-delivery-message is-error" role="alert">{deliveryError}</p>}
              {deliveryNotice && <p className="report-delivery-message is-success" role="status">{deliveryNotice}</p>}
              <article className="report-preview-document">
                <header className="report-preview-brand">
                  <Image src="/images/sunrise-logo.svg" alt="Sunrise Motel logo" width={400} height={480} unoptimized />
                  <div>
                    <span>Sunrise Motel · Management report</span>
                    <h2 id="report-preview-title">{data.label}</h2>
                    <p>{periodLabel} · {data.user ? `${data.user.staffCode} — ${data.user.name}` : "All users"}</p>
                  </div>
                </header>
                <section className="report-preview-summary" aria-label="Report figures">
                  <h3>Key figures</h3>
                  <div className="report-preview-metrics">
                    {data.summary.slice(0, 4).map((metric) => (
                      <div key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong></div>
                    ))}
                  </div>
                  {data.summary.length > 4 && (
                    <div className="report-preview-indicators">
                      <h4>Additional indicators</h4>
                      <dl>
                        {data.summary.slice(4).map((metric) => (
                          <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>
                        ))}
                      </dl>
                    </div>
                  )}
                </section>
                {data.note && (
                  <aside className="report-explorer-note">
                    <strong>How to read this report</strong>
                    <ul>{reportNoteItems(data.note).map((item) => <li key={item}>{item}</li>)}</ul>
                  </aside>
                )}
                {reportSections.map((section) => renderTable(section.title, section.columns, section.rows, true))}
                <footer className="report-preview-footer">Confidential management information · Generated in Malawi time (CAT)</footer>
              </article>
            </div>
          </section>
        </div>
      )}
      {emailConfirmOpen && data && (
        <div className="report-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !deliveryBusy) setEmailConfirmOpen(false); }}>
          <section className="report-email-dialog" role="dialog" aria-modal="true" aria-labelledby="report-email-title">
            <button type="button" className="report-dialog-close" onClick={() => setEmailConfirmOpen(false)} aria-label="Close email confirmation" disabled={deliveryBusy}><X size={18} /></button>
            <span className="report-email-icon"><Mail size={20} /></span>
            <h2 id="report-email-title">Email this report?</h2>
            <p>A branded PDF of <strong>{data.label}</strong> for <strong>{periodLabel}</strong> will be sent to all active administrator email addresses.</p>
            <div className="report-email-summary">
              <span>Included records</span><strong>{displayedCount} {displayedUnit}</strong>
              <span>Staff filter</span><strong>{data.user ? `${data.user.staffCode} — ${data.user.name}` : "All users"}</strong>
            </div>
            {deliveryError && <p className="report-delivery-message is-error" role="alert">{deliveryError}</p>}
            <div className="report-email-actions">
              <button type="button" className="admin-btn admin-btn-secondary" onClick={() => setEmailConfirmOpen(false)} disabled={deliveryBusy}>Cancel</button>
              <button type="button" className="admin-btn admin-btn-primary" onClick={() => void emailReport()} disabled={deliveryBusy}>
                {deliveryBusy ? <Loader2 size={15} className="report-explorer-spin" /> : <Mail size={15} />}
                Send report PDF
              </button>
            </div>
          </section>
        </div>
      )}
      <style jsx>{`
        .section-toolbar { align-items: flex-end; }
        .report-header-actions { display: flex; flex-wrap: wrap; gap: 9px; }
        .report-header-actions button { min-height: 42px; }
        .report-filter-panel, .report-key-figures, .mra-period-panel { border: 1px solid #e6e2d9; border-radius: 16px; background: #fff; box-shadow: 0 8px 24px rgba(37, 46, 36, .035); }
        .report-filter-panel { padding: 18px; }
        .report-filter-heading, .report-subsection-heading { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
        .report-filter-heading { margin-bottom: 15px; }
        .report-filter-heading h3, .report-subsection-heading h3 { margin: 0; color: #263a2b; font-size: 15px; }
        .report-filter-heading p, .report-subsection-heading p { margin: 4px 0 0; color: #756c64; font-size: 12px; line-height: 1.5; }
        .report-period-chip, .report-subsection-heading > span { flex: 0 0 auto; padding: 7px 10px; border: 1px solid #e7e2d8; border-radius: 999px; background: #faf8f3; color: #514941; font-size: 11px; font-weight: 700; }
        .report-explorer-controls { display: grid; grid-template-columns: minmax(220px, 1.3fr) repeat(2, minmax(140px, .8fr)) minmax(165px, 1fr) minmax(185px, 1fr) auto; gap: 12px; align-items: end; }
        .report-explorer-controls label { display: grid; gap: 6px; color: #554d45; font-size: 12px; font-weight: 700; }
        .report-explorer-controls select, .report-explorer-controls input { box-sizing: border-box; width: 100%; min-height: 42px; padding: 8px 10px; border: 1px solid #ded7ce; border-radius: 9px; background: white; color: #28231e; font: inherit; font-weight: 400; }
        .report-explorer-controls select:focus, .report-explorer-controls input:focus { outline: 3px solid rgba(232, 134, 36, .2); border-color: #b96c1d; }
        .report-explorer-controls small { min-height: 28px; color: #756c64; font-size: 10px; font-weight: 400; line-height: 1.4; }
        .report-key-figures { margin-top: 18px; padding: 18px; }
        .report-explorer-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin-top: 13px; }
        .report-explorer-summary > div { min-width: 0; display: grid; align-content: space-between; gap: 8px; min-height: 88px; padding: 14px; border: 1px solid #e7e6df; border-radius: 12px; background: #fbfcf9; }
        .report-explorer-summary strong { color: #263a2b; font: 700 20px/1.25 Georgia, serif; overflow-wrap: anywhere; }
        .report-explorer-summary span { color: #635e55; font-size: 11px; line-height: 1.45; }
        .report-more-figures { margin-top: 12px; border-top: 1px solid #ece9e2; }
        .report-more-figures summary { display: flex; align-items: center; gap: 8px; padding: 13px 2px 2px; color: #39513c; font-size: 12px; font-weight: 700; cursor: pointer; }
        .report-more-figures summary span { display: inline-grid; min-width: 21px; height: 21px; place-items: center; border-radius: 999px; background: #eef3ec; font-size: 10px; }
        .report-indicator-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0 20px; margin: 10px 0 2px; }
        .report-indicator-list > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 12px; padding: 10px 0; border-bottom: 1px solid #eeeae2; }
        .report-indicator-list dt { color: #635e55; font-size: 11px; line-height: 1.45; }
        .report-indicator-list dd { margin: 0; color: #263a2b; font-size: 12px; font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
        .report-explorer-note { margin: 16px 0; padding: 14px 16px; border: 1px solid #f0dfc8; border-left: 4px solid #e88624; border-radius: 10px; background: #fffaf3; color: #554d45; font-size: 12px; line-height: 1.6; }
        .report-explorer-note strong { display: block; margin-bottom: 4px; color: #3a332b; font-size: 12px; }
        .report-explorer-note ul { display: grid; gap: 6px; margin: 8px 0 0; padding-left: 19px; list-style: disc; }
        .report-explorer-note li { padding-left: 2px; }
        .report-explorer-toolbar { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin: 18px 0 8px; color: #756c64; font-size: 11px; }
        .report-record-sections { display: grid; gap: 15px; }
        .report-explorer-error, .report-delivery-message { padding: 11px 14px; border-radius: 9px; font-size: 12px; line-height: 1.5; }
        .report-explorer-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .report-explorer-error button { flex: 0 0 auto; }
        .report-explorer-error, .report-delivery-message.is-error { border: 1px solid #f2d3cc; background: #fff6f4; color: #8c2d20; }
        .report-delivery-message.is-success { border: 1px solid #d5e8d8; background: #f3fbf4; color: #2f6844; }
        .report-explorer-loading { display: flex; align-items: center; gap: 8px; margin: 18px 0; color: #756c64; font-size: 13px; }
        .mra-period-panel { margin: 16px 0; padding: 18px; }
        .mra-period-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; }
        .mra-period-heading h3 { margin: 0; font-size: 15px; color: #263a2b; }
        .mra-period-heading p, .mra-payment-balance { color: #756c64; font-size: 12px; line-height: 1.5; }
        .mra-payment-balance { padding: 10px 12px; border-radius: 9px; background: #f4f6f1; }
        .mra-payment-form { display: grid; grid-template-columns: repeat(3, minmax(150px, 1fr)); gap: 11px; align-items: end; }
        .mra-payment-form label { display: grid; gap: 6px; color: #554d45; font-size: 11px; font-weight: 700; }
        .mra-payment-form input, .mra-payment-form select { box-sizing: border-box; width: 100%; min-height: 39px; padding: 8px 10px; border: 1px solid #ded7ce; border-radius: 9px; background: white; color: #28231e; font: inherit; font-weight: 400; }
        .mra-payment-note { grid-column: span 2; }
        .mra-action-error { color: #8c2d20; font-size: 12px; }
        .mra-action-notice { color: #2f6844; font-size: 12px; }
        .mra-payment-disclaimer { display: block; margin-top: 11px; color: #756c64; font-size: 10px; }
        .report-explorer-spin { animation: report-spin 1s linear infinite; }
        .report-dialog-backdrop { position: fixed; inset: 0; z-index: 12000; display: grid; place-items: center; padding: 18px; background: rgba(22, 30, 23, .62); }
        .report-preview-dialog { display: grid; grid-template-rows: auto minmax(0, 1fr); width: min(1120px, 100%); max-height: min(92vh, 1000px); overflow: hidden; border-radius: 16px; background: #f1f0eb; box-shadow: 0 24px 80px rgba(0, 0, 0, .28); }
        .report-dialog-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 13px 17px; border-bottom: 1px solid #e5e0d7; background: #fff; }
        .report-dialog-toolbar > div:first-child { display: grid; gap: 3px; }
        .report-dialog-toolbar strong { color: #263a2b; font-size: 14px; }
        .report-dialog-toolbar span { color: #756c64; font-size: 11px; }
        .report-dialog-toolbar > div:last-child { display: flex; align-items: center; gap: 8px; }
        .report-dialog-close { display: inline-grid; width: 38px; height: 38px; place-items: center; border: 1px solid #e6e2d9; border-radius: 9px; background: #fff; color: #354638; cursor: pointer; }
        .report-dialog-close:disabled { cursor: not-allowed; opacity: .55; }
        .report-preview-scroll { overflow: auto; padding: 24px; }
        .report-preview-document { width: min(100%, 980px); margin: 0 auto; padding: 34px; border: 1px solid #e1dfd7; border-radius: 12px; background: #fff; box-shadow: 0 8px 24px rgba(37, 46, 36, .08); }
        .report-preview-brand { display: flex; align-items: center; gap: 17px; padding-bottom: 20px; border-bottom: 3px solid #e88624; }
        .report-preview-brand img { width: 58px; height: auto; object-fit: contain; }
        .report-preview-brand span { color: #756c64; font-size: 10px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
        .report-preview-brand h2 { margin: 5px 0 4px; color: #263a2b; font: 700 23px/1.2 Georgia, serif; }
        .report-preview-brand p { margin: 0; color: #756c64; font-size: 11px; }
        .report-preview-summary { margin: 20px 0; padding: 18px; border: 1px solid #e6e2d9; border-radius: 12px; background: #fff; }
        .report-preview-summary > h3, .report-preview-indicators h4 { margin: 0; color: #263a2b; font-size: 14px; }
        .report-preview-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
        .report-preview-metrics > div { display: grid; align-content: space-between; gap: 9px; min-height: 92px; padding: 14px; border: 1px solid #e4e6df; border-radius: 9px; background: #f8faf6; }
        .report-preview-metrics span { color: #635e55; font-size: 10px; line-height: 1.4; }
        .report-preview-metrics strong { color: #263a2b; font: 700 17px/1.25 Georgia, serif; overflow-wrap: anywhere; }
        .report-preview-indicators { margin-top: 18px; padding-top: 15px; border-top: 1px solid #e6e2d9; }
        .report-preview-indicators dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 22px; margin-top: 6px; }
        .report-preview-indicators dl > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 12px; padding: 10px 0; border-bottom: 1px solid #eeeae2; }
        .report-preview-indicators dt { color: #635e55; font-size: 11px; line-height: 1.45; }
        .report-preview-indicators dd { margin: 0; color: #263a2b; font-size: 12px; font-weight: 700; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .report-preview-footer { margin-top: 25px; padding-top: 12px; border-top: 1px solid #e6e2d9; color: #756c64; font-size: 10px; }
        .report-email-dialog { position: relative; width: min(480px, 100%); padding: 28px; border-radius: 16px; background: #fff; box-shadow: 0 24px 80px rgba(0, 0, 0, .28); }
        .report-email-dialog > .report-dialog-close { position: absolute; top: 16px; right: 16px; }
        .report-email-icon { display: inline-grid; width: 44px; height: 44px; place-items: center; margin-bottom: 15px; border-radius: 13px; background: #eef3ec; color: #39513c; }
        .report-email-dialog h2 { margin: 0 42px 8px 0; color: #263a2b; font: 700 22px/1.25 Georgia, serif; }
        .report-email-dialog > p { color: #635e55; font-size: 13px; line-height: 1.6; }
        .report-email-summary { display: grid; grid-template-columns: 1fr auto; gap: 9px 16px; margin: 17px 0; padding: 14px; border-radius: 10px; background: #f7f8f4; font-size: 11px; }
        .report-email-summary span { color: #756c64; }
        .report-email-summary strong { color: #354638; text-align: right; }
        .report-email-actions { display: flex; justify-content: flex-end; gap: 9px; margin-top: 20px; }
        @keyframes report-spin { to { transform: rotate(360deg); } }
        @media (max-width: 1200px) { .report-explorer-controls { grid-template-columns: repeat(3, minmax(160px, 1fr)); } }
        @media (max-width: 760px) {
          .section-toolbar { align-items: flex-start; flex-direction: column; }
          .report-header-actions { width: 100%; }
          .report-header-actions button { flex: 1 1 auto; }
          .report-explorer-controls { grid-template-columns: 1fr 1fr; }
          .report-explorer-controls .admin-btn { justify-self: start; }
          .mra-payment-form { grid-template-columns: 1fr 1fr; }
          .report-preview-scroll { padding: 12px; }
          .report-preview-document { padding: 20px; }
        }
        @media (max-width: 560px) {
          .report-explorer-controls { grid-template-columns: 1fr; }
          .report-filter-heading, .report-subsection-heading, .mra-period-heading { align-items: flex-start; flex-direction: column; }
          .report-period-chip, .report-subsection-heading > span { align-self: flex-start; }
          .report-preview-brand { align-items: flex-start; }
          .report-preview-brand img { width: 42px; height: auto; }
          .report-preview-brand h2 { font-size: 18px; }
          .report-preview-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .report-preview-indicators dl { grid-template-columns: 1fr; }
          .report-preview-summary { padding: 14px; }
          .report-preview-document { padding: 16px; }
          .report-explorer-error { align-items: flex-start; flex-direction: column; }
          .report-dialog-toolbar { align-items: flex-start; }
          .report-dialog-toolbar span { display: none; }
          .report-dialog-toolbar > div:last-child { flex: 0 0 auto; }
          .report-dialog-toolbar .admin-btn { min-height: 38px; padding: 0 9px; font-size: 11px; }
          .report-dialog-toolbar .admin-btn svg { display: none; }
          .mra-payment-form { grid-template-columns: 1fr; }
          .mra-payment-note { grid-column: auto; }
          .report-email-dialog { padding: 22px; }
        }
      `}</style>
      <style jsx global>{`
        .admin-reports-page .report-explorer-table-section {
          min-width: 0;
          margin-top: 14px;
          padding: 16px;
          border: 1px solid #e6e2d9;
          border-radius: 14px;
          background: #fff;
        }
        .admin-reports-page .report-explorer-table-section h3 {
          margin: 0 0 12px;
          color: #263a2b;
          font-size: 15px;
        }
        .admin-reports-page .report-explorer-table-wrap {
          min-width: 0;
          overflow: auto;
          border: 1px solid #e6e2d9;
          border-radius: 10px;
          background: #fff;
        }
        .admin-reports-page .report-explorer-table {
          width: 100%;
          min-width: max-content;
          border-collapse: collapse;
          font-size: 12px;
        }
        .admin-reports-page .report-explorer-table th,
        .admin-reports-page .report-explorer-table td {
          min-width: 92px;
          max-width: 330px;
          padding: 10px 12px;
          border-bottom: 1px solid #eeeae2;
          text-align: left;
          vertical-align: top;
          white-space: normal;
          overflow-wrap: anywhere;
          line-height: 1.45;
        }
        .admin-reports-page .report-explorer-table th {
          position: sticky;
          top: 0;
          z-index: 1;
          background: #f2f5ef;
          color: #354638;
          font-size: 10px;
          font-weight: 700;
          letter-spacing: .035em;
        }
        .admin-reports-page .report-explorer-table tbody tr:nth-child(even) {
          background: #fbfcf9;
        }
        .admin-reports-page .report-explorer-table tbody tr:hover {
          background: #f4f7f1;
        }
        .admin-reports-page .report-explorer-table tbody tr:last-child td {
          border-bottom: 0;
        }
        .admin-reports-page .report-explorer-table td {
          color: #39332e;
        }
        .admin-reports-page .report-empty-state {
          display: grid;
          justify-items: center;
          gap: 7px;
          padding: 26px 18px;
          color: #756c64;
          text-align: center;
        }
        .admin-reports-page .report-empty-state svg { color: #8c9c87; }
        .admin-reports-page .report-empty-state strong { color: #354638; font-size: 13px; }
        .admin-reports-page .report-empty-state p {
          max-width: 52ch;
          margin: 0;
          font-size: 12px;
          line-height: 1.5;
        }
        .admin-reports-page .report-explorer-table-section.report-preview-table-section {
          margin-top: 18px;
          padding: 14px;
        }
        .admin-reports-page .report-preview-table-section .report-explorer-table th,
        .admin-reports-page .report-preview-table-section .report-explorer-table td {
          min-width: 90px;
          font-size: 10px;
        }
        @media (max-width: 560px) {
          .admin-reports-page .report-explorer-table-section { padding: 12px; }
          .admin-reports-page .report-explorer-table th,
          .admin-reports-page .report-explorer-table td { min-width: 84px; padding: 9px; }
        }
      `}</style>
    </section>
  );
}
