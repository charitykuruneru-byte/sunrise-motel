"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileText, Loader2, Mail, Printer, RefreshCw, Save, Search, X } from "lucide-react";
import { adminFetch } from "@/lib/admin-action-client";
import { formatMalawi } from "@/lib/time";

type QuoteLine = {
  roomType: string;
  quantity: number;
  guestsPerRoom: number;
  nights: number;
  total: number;
  subtotal: number;
  taxAmount: number;
};
type QuoteRequest = {
  id: string;
  quoteNumber: string;
  companyName: string | null;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  checkIn: string;
  checkOut: string;
  roomsCount: number;
  guestsCount: number;
  roomLinesJson: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  taxInclusive: boolean;
  availabilityNote: string;
  notes: string | null;
  status: string;
  validUntil: string;
  createdAt: string;
  invoice: { id: string; invoiceNumber: string; status: string; issuedAt: string } | null;
};

const STATUSES = ["requested", "quoted", "accepted", "declined"];
const money = (amount: number) => `MWK ${Math.round(amount).toLocaleString("en-US")}`;
const date = (value: string) => formatMalawi(value, { withYear: true });

export type QuoteStatusFilter = "all" | (typeof STATUSES)[number];
export type QuoteInvoiceFilter = "all" | "invoice-needed" | "invoice-issued";
type QuoteManagementProps = { statusFilter?: QuoteStatusFilter; invoiceFilter?: QuoteInvoiceFilter };
const STATUS_LABELS: Record<QuoteStatusFilter, string> = {
  all: "All quote requests",
  requested: "Needs review",
  quoted: "Quoted",
  accepted: "Accepted",
  declined: "Declined",
};
const INVOICE_FILTER_LABELS: Record<QuoteInvoiceFilter, string> = {
  all: "All invoice states",
  "invoice-needed": "Accepted · ready to invoice",
  "invoice-issued": "Pro-formas issued",
};

function linesFrom(raw: string): QuoteLine[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as QuoteLine[] : [];
  } catch (error) {
    console.error("Quote request lines are invalid JSON.", error);
    return [];
  }
}

export function QuoteManagement({ statusFilter = "all", invoiceFilter = "all" }: QuoteManagementProps) {
  const [quotes, setQuotes] = useState<QuoteRequest[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [printQuote, setPrintQuote] = useState<QuoteRequest | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const response = await adminFetch("/api/admin/quotes");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load quote requests.");
      const nextQuotes = (data.quotes ?? []) as QuoteRequest[];
      setQuotes(nextQuotes);
      setStatuses(Object.fromEntries(nextQuotes.map((quote) => [quote.id, quote.status])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load quote requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!printQuote) return;
    const timer = window.setTimeout(() => window.print(), 50);
    const clear = () => setPrintQuote(null);
    window.addEventListener("afterprint", clear, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", clear);
    };
  }, [printQuote]);

  const saveStatus = async (quote: QuoteRequest) => {
    setBusyId(quote.id);
    setError("");
    try {
      const response = await adminFetch("/api/admin/quotes", {
        method: "PATCH",
        body: JSON.stringify({ id: quote.id, status: statuses[quote.id] }),
      });
      const data = await response.json();
      if (data.cancelled) {
        setStatuses((current) => ({ ...current, [quote.id]: quote.status }));
        return;
      }
      if (!response.ok) throw new Error(data.error || "Could not update quote status.");
      setQuotes((items) => items.map((item) => item.id === quote.id ? { ...data.quote, invoice: item.invoice } : item));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not update quote status.");
    } finally {
      setBusyId("");
    }
  };

  const issueInvoice = async (quote: QuoteRequest) => {
    setBusyId(quote.id);
    setError("");
    setNotice("");
    try {
      const response = await adminFetch("/api/admin/quotes", {
        method: "POST",
        body: JSON.stringify({ id: quote.id }),
      });
      const data = await response.json();
      if (data.cancelled) return;
      if (!response.ok) throw new Error(data.error || "Could not create the pro-forma invoice.");
      const invoice = data.invoice as NonNullable<QuoteRequest["invoice"]>;
      setQuotes((items) => items.map((item) => item.id === quote.id ? { ...item, invoice } : item));
      setNotice(data.alreadyExists
        ? `${invoice.invoiceNumber} was already issued for ${quote.quoteNumber}.`
        : `Pro-forma ${invoice.invoiceNumber} was created for ${quote.quoteNumber}. It does not reserve rooms.`);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : "Could not create the pro-forma invoice.");
    } finally {
      setBusyId("");
    }
  };

  const normalizedSearch = search.trim().toLocaleLowerCase();
  const activeViewLabel = invoiceFilter !== "all"
    ? INVOICE_FILTER_LABELS[invoiceFilter]
    : STATUS_LABELS[statusFilter];
  const visibleQuotes = quotes.filter((quote) => {
    if (statusFilter !== "all" && quote.status !== statusFilter) return false;
    if (invoiceFilter === "invoice-needed" && (quote.status !== "accepted" || quote.invoice)) return false;
    if (invoiceFilter === "invoice-issued" && !quote.invoice) return false;
    if (!normalizedSearch) return true;
    const roomCategories = linesFrom(quote.roomLinesJson).map((line) => line.roomType).join(" ");
    return [
      quote.quoteNumber,
      quote.companyName,
      quote.contactName,
      quote.contactEmail,
      quote.contactPhone,
      quote.checkIn,
      quote.checkOut,
      roomCategories,
      quote.invoice?.invoiceNumber,
    ].some((value) => value?.toLocaleLowerCase().includes(normalizedSearch));
  });

  return (
    <section className="admin-content-section quote-management">
      <div className="section-toolbar">
        <div className="toolbar-info"><h2>Group quote requests</h2><p>Review room-by-room estimates, confirm acceptance, then issue one linked pro-forma invoice. Requests never hold rooms or create bookings.</p></div>
        <button type="button" className="admin-btn admin-btn-secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={15} /> Refresh</button>
      </div>
      <div className="quote-management-summary">
        <div><strong>{quotes.length}</strong><span>Total inquiries</span></div>
        <div><strong>{quotes.filter((quote) => quote.status === "requested").length}</strong><span>Need review</span></div>
        <div><strong>{quotes.filter((quote) => quote.status === "accepted" && !quote.invoice).length}</strong><span>Accepted · ready to invoice</span></div>
        <div><strong>{quotes.filter((quote) => quote.invoice).length}</strong><span>Pro-formas issued</span></div>
      </div>
      <div className="quote-management-controls">
        <label className="quote-management-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search quote requests</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search company, contact, quote, or room category" />
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={15} /></button>}
        </label>
        <div className="quote-management-filter-state"><small>Current view</small><strong>{activeViewLabel}</strong></div>
        <span className="quote-management-result-count" role="status" aria-live="polite">{visibleQuotes.length} matching · {quotes.length} total</span>
      </div>
      {error && <p className="quote-management-error" role="alert">{error}</p>}
      {notice && <p className="quote-management-notice" role="status"><CheckCircle2 size={16} />{notice}</p>}
      {loading ? <div className="empty-state"><Loader2 size={24} className="quote-management-spin" /><p>Loading quote requests…</p></div>
        : quotes.length === 0 ? <div className="empty-state quote-management-empty">
          <FileText size={28} />
          <h3>No group quote requests yet</h3>
          <p>Current view: <strong>{activeViewLabel}</strong>. Filters narrow existing requests; a request will appear here after a group inquiry is submitted.</p>
        </div>
          : visibleQuotes.length === 0 ? <div className="empty-state"><p>No quote requests match <strong>{activeViewLabel}</strong>{search ? ` or “${search}”` : ""}. Try another filter or search term.</p></div>
            : <div className="quote-management-list">
            {visibleQuotes.map((quote) => (
              <article className="quote-management-card" key={quote.id}>
                <div className="quote-management-card-head">
                  <div><span className="quote-management-ref">{quote.quoteNumber}</span><h3>{quote.companyName || quote.contactName}</h3><p>{quote.contactName} · {quote.contactEmail || quote.contactPhone || "No contact details"}</p></div>
                  <span className={`status-pill quote-status-${quote.status}`}>{quote.status}</span>
                </div>
                <div className="quote-management-facts">
                  <div><small>Stay</small><strong>{quote.checkIn} → {quote.checkOut}</strong></div>
                  <div><small>Rooms / guests</small><strong>{quote.roomsCount} / {quote.guestsCount}</strong></div>
                  <div><small>Estimate</small><strong>{money(quote.totalAmount)}</strong></div>
                  <div><small>Requested</small><strong>{date(quote.createdAt)}</strong></div>
                </div>
                <details className="quote-management-details">
                  <summary>Room categories, quantities, and pricing</summary>
                  <div className="quote-management-lines">
                    {linesFrom(quote.roomLinesJson).map((line, index) => (
                      <div className="quote-management-line" key={`${line.roomType}-${index}`}>
                        <div><strong>{line.roomType}</strong><small>{line.guestsPerRoom} guest{line.guestsPerRoom === 1 ? "" : "s"} per room · {line.nights} night{line.nights === 1 ? "" : "s"}</small></div>
                        <span>{line.quantity} room{line.quantity === 1 ? "" : "s"}</span>
                        <strong>{money(line.subtotal)} before tax</strong>
                        <strong>{money(line.total)} total</strong>
                      </div>
                    ))}
                  </div>
                  <p><strong>Before tax:</strong> {money(quote.subtotal)} · <strong>VAT:</strong> {money(quote.taxAmount)} {quote.taxInclusive ? "(included in estimate)" : "(calculated)"}</p>
                  {quote.notes && <p><strong>Special requirements:</strong> {quote.notes}</p>}
                  <p className="quote-management-caveat">{quote.availabilityNote}</p>
                  <small>Estimate valid until {date(quote.validUntil)}.</small>
                </details>
                {quote.invoice ? (
                  <div className="quote-management-invoice">
                    <div><FileText size={17} /><span><strong>{quote.invoice.invoiceNumber}</strong><small>Pro-forma issued {date(quote.invoice.issuedAt)} · {quote.invoice.status}</small></span></div>
                    <a className="admin-btn admin-btn-secondary" href={`/api/invoices/${encodeURIComponent(quote.invoice.id)}`}>Download invoice</a>
                  </div>
                ) : quote.status === "accepted" ? (
                  <p className="quote-management-invoice-hint">Accepted and ready: issue a room-category invoice when the customer is ready. This will not create a booking or reserve rooms.</p>
                ) : (
                  <p className="quote-management-invoice-hint">To prevent accidental billing, mark the estimate accepted before issuing its pro-forma invoice.</p>
                )}
                <div className="quote-management-actions">
                  <label>Status
                    <select value={statuses[quote.id] ?? quote.status} onChange={(event) => setStatuses((current) => ({ ...current, [quote.id]: event.target.value }))}>
                      {STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
                    </select>
                  </label>
                  <button type="button" className="admin-btn admin-btn-primary" onClick={() => void saveStatus(quote)} disabled={busyId === quote.id || statuses[quote.id] === quote.status}>
                    {busyId === quote.id ? <Loader2 size={14} className="quote-management-spin" /> : <Save size={14} />} Save status
                  </button>
                  {!quote.invoice && <button type="button" className="admin-btn admin-btn-secondary" onClick={() => void issueInvoice(quote)} disabled={busyId === quote.id || quote.status !== "accepted"} title={quote.status !== "accepted" ? "Mark the quote as accepted first." : "Create one pro-forma invoice with each requested room category."}>
                    {busyId === quote.id ? <Loader2 size={14} className="quote-management-spin" /> : <FileText size={14} />} Create pro-forma invoice
                  </button>}
                  <button type="button" className="admin-btn admin-btn-secondary" onClick={() => setPrintQuote(quote)}><Printer size={14} /> Print estimate</button>
                  {quote.contactEmail
                    ? <a className="admin-btn admin-btn-secondary" href={`mailto:${quote.contactEmail}?subject=${encodeURIComponent(`Sunrise Motel group quote ${quote.quoteNumber}`)}&body=${encodeURIComponent(`Hello ${quote.contactName},\n\nWe are following up on your group stay request ${quote.quoteNumber} for ${quote.checkIn} to ${quote.checkOut}. The current estimate is ${money(quote.totalAmount)}. Please note that room availability is not guaranteed until confirmed by the motel.\n\nSunrise Motel`)}`}><Mail size={14} /> Email follow-up</a>
                    : <small>Phone follow-up needed</small>}
                </div>
              </article>
            ))}
          </div>}
      {printQuote && <div className="quote-print">
        <h1>Sunrise Motel — Group stay estimate</h1>
        <p><strong>Reference:</strong> {printQuote.quoteNumber} · <strong>Prepared:</strong> {date(printQuote.createdAt)}</p>
        <p><strong>Company:</strong> {printQuote.companyName || "—"} · <strong>Contact:</strong> {printQuote.contactName} · {printQuote.contactEmail || printQuote.contactPhone}</p>
        <p><strong>Stay:</strong> {printQuote.checkIn} to {printQuote.checkOut} · <strong>Rooms:</strong> {printQuote.roomsCount} · <strong>Guests:</strong> {printQuote.guestsCount}</p>
        <table><thead><tr><th>Rooms</th><th>Room type</th><th>Guests / room</th><th>Nights</th><th>Estimated total</th></tr></thead><tbody>
          {linesFrom(printQuote.roomLinesJson).map((line, index) => <tr key={`${line.roomType}-${index}`}><td>{line.quantity}</td><td>{line.roomType}</td><td>{line.guestsPerRoom}</td><td>{line.nights}</td><td>{money(line.total)}</td></tr>)}
        </tbody></table>
        <p><strong>Subtotal:</strong> {money(printQuote.subtotal)} · <strong>Tax:</strong> {money(printQuote.taxAmount)} · <strong>Estimate:</strong> {money(printQuote.totalAmount)}</p>
        <p>{printQuote.availabilityNote}</p>
        {printQuote.notes && <p><strong>Notes:</strong> {printQuote.notes}</p>}
      </div>}
      <style jsx>{`
        .quote-management-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 18px 0; }
        .quote-management-summary > div { display: grid; gap: 3px; padding: 15px; border: 1px solid #e9e3dc; border-radius: 13px; background: #fff; }
        .quote-management-summary strong { font: 600 24px Georgia, serif; }
        .quote-management-summary span, .quote-management-card-head p { color: #766e65; font-size: 12px; }
        .quote-management-controls { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 18px 0; }
        .quote-management-search { display: flex; align-items: center; gap: 9px; width: min(100%, 560px); min-height: 42px; padding: 0 11px; border: 1px solid #e3ddd5; border-radius: 10px; background: #fff; color: #827970; }
        .quote-management-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: #302b26; font: inherit; font-size: 13px; }
        .quote-management-search button { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 7px; background: #f4f0eb; color: #62594f; cursor: pointer; }
        .quote-management-filter-state { display: grid; gap: 2px; flex: 0 0 auto; }
        .quote-management-filter-state small { color: #827970; font-size: 10px; }
        .quote-management-filter-state strong { color: #554a3f; font-size: 12px; }
        .quote-management-result-count { flex: 0 0 auto; color: #766e65; font-size: 12px; }
        .quote-management-empty { display: grid; justify-items: center; gap: 8px; padding: 30px 18px; text-align: center; }
        .quote-management-empty > svg { color: #a15f24; }
        .quote-management-empty h3 { margin: 0; font: 600 20px Georgia, serif; }
        .quote-management-empty p { max-width: 520px; color: #766e65; line-height: 1.6; }
        .quote-management-list { display: grid; gap: 14px; }
        .quote-management-card { padding: 18px; border: 1px solid #e9e3dc; border-radius: 16px; background: #fff; }
        .quote-management-card-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
        .quote-management-ref { color: #96591e; font-size: 11px; font-weight: 800; letter-spacing: .1em; }
        .quote-management-card-head h3 { margin: 5px 0; font: 600 20px Georgia, serif; }
        .quote-management-card-head p { margin: 0; }
        .quote-management-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 17px 0; padding: 13px 0; border-block: 1px solid #eee9e3; }
        .quote-management-facts div { display: grid; gap: 4px; }
        .quote-management-facts small { color: #81786f; }
        .quote-management-facts strong { font-size: 13px; }
        .quote-management-details { color: #514941; font-size: 13px; }
        .quote-management-details summary { cursor: pointer; font-weight: 750; }
        .quote-management-lines { display: grid; gap: 7px; margin-top: 12px; }
        .quote-management-line { display: grid; grid-template-columns: minmax(130px, 1.4fr) minmax(70px, .6fr) minmax(110px, 1fr) minmax(110px, 1fr); align-items: center; gap: 10px; padding: 10px; border: 1px solid #eee9e3; border-radius: 9px; background: #fff; }
        .quote-management-line > div { display: grid; gap: 3px; }
        .quote-management-line small { color: #81786f; }
        .quote-management-caveat { padding: 10px; background: #fbf5ec; border-radius: 8px; }
        .quote-management-invoice { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; padding: 12px; border: 1px solid #d7e8db; border-radius: 11px; background: #f4faf5; }
        .quote-management-invoice > div { display: flex; align-items: center; gap: 9px; color: #327047; }
        .quote-management-invoice span { display: grid; gap: 3px; }
        .quote-management-invoice small { color: #647668; }
        .quote-management-invoice-hint { margin: 14px 0 0; color: #6f665d; font-size: 12px; line-height: 1.5; }
        .quote-management-actions { display: flex; align-items: end; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
        .quote-management-actions label { display: grid; gap: 4px; color: #6f665d; font-size: 11px; }
        .quote-management-actions select { min-height: 36px; border: 1px solid #ded7ce; border-radius: 8px; background: white; }
        .quote-management-error { color: #8c2d20; }
        .quote-management-notice { display: flex; align-items: flex-start; gap: 8px; padding: 11px 12px; border: 1px solid #d7e8db; border-radius: 9px; background: #f4faf5; color: #286840; font-size: 13px; }
        .quote-management-spin { animation: quote-management-spin 1s linear infinite; }
        .quote-print { display: none; }
        @keyframes quote-management-spin { to { transform: rotate(360deg); } }
        @media (max-width: 760px) { .quote-management-facts { grid-template-columns: 1fr 1fr; } .quote-management-summary { grid-template-columns: 1fr 1fr; } .quote-management-line { grid-template-columns: 1fr 1fr; } }
        @media (max-width: 760px) { .quote-management-filter-state { display: none; } }
        @media (max-width: 520px) { .quote-management-controls, .quote-management-invoice { align-items: stretch; flex-direction: column; } .quote-management-result-count { align-self: flex-end; } .quote-management-summary { grid-template-columns: 1fr; } }
        @media print {
          body * { visibility: hidden !important; }
          .quote-print, .quote-print * { visibility: visible !important; }
          .quote-print { display: block !important; position: absolute; inset: 0; padding: 30px; color: #171513; background: white; font: 12px Arial, sans-serif; }
          .quote-print h1 { font: 24px Georgia, serif; }
          .quote-print table { width: 100%; border-collapse: collapse; margin: 20px 0; }
          .quote-print th, .quote-print td { padding: 9px; border: 1px solid #ccc; text-align: left; }
        }
      `}</style>
    </section>
  );
}
