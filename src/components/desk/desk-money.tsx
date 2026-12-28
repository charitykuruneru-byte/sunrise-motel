"use client";

import { Banknote, CheckCircle2, CreditCard, FileText, Loader2, Receipt, RefreshCw, Search, Wallet, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMalawi } from "@/lib/time";
import { api, BTN, BTN_DANGER, BTN_PRIMARY, CARD, INPUT, money } from "./shared";

type Payment = {
  id: string;
  amount: number;
  channel: string;
  txnRef: string | null;
  payerName: string | null;
  payerPhone: string | null;
  status: string;
  note: string | null;
  rejectedReason: string | null;
  verifiedByLabel: string | null;
  createdAt: string;
  booking: {
    reference: string;
    guestName: string;
    totalAmount: number;
    amountPaid: number;
    status: string;
    checkIn: string;
  } | null;
};

type BillItem = {
  id: string;
  category: string;
  description: string;
  qty: number;
  unitPrice: number;
  amount: number;
  status: string;
  voidReason: string | null;
  postedByLabel: string | null;
  createdAt: string;
};

type Bill = {
  bookingId: string;
  reference: string;
  guestName: string;
  roomNumber: string | null;
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  amountPaid: number;
  balanceDue: number;
  invoice: { invoiceNumber: string; status: string; totalAmount: number; balanceDue: number } | null;
  items: BillItem[];
  totals: { total: number; openCount: number };
};

type Invoice = {
  id: string;
  invoiceNumber: string;
  bookingRef: string;
  guestName: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  status: string;
  createdAt: string;
};

export default function DeskMoney({
  setToast,
  onChanged,
  readOnly,
  isAdmin,
}: {
  setToast: (message: string) => void;
  onChanged: () => Promise<void>;
  readOnly: boolean;
  /** ADDENDUM (authority matrix): verifying, rejecting, voiding, charging and regenerating are admin only. */
  isAdmin: boolean;
}) {
  const [queue, setQueue] = useState<Payment[]>([]);
  const [ledger, setLedger] = useState<Payment[]>([]);
  const [totals, setTotals] = useState({
    queueCount: 0,
    queueAmount: 0,
    verifiedAmount: 0,
    rejectedCount: 0,
    byChannel: {} as Record<string, number>,
  });
  const [bills, setBills] = useState<Bill[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [cash, setCash] = useState({ bookingId: "", amount: "", channel: "cash", txnRef: "" });
  const [charge, setCharge] = useState({ bookingId: "", category: "extras", description: "", qty: "1", unitPrice: "" });
  const [openBill, setOpenBill] = useState<string | null>(null);
  const [queueQuery, setQueueQuery] = useState("");
  const [billQuery, setBillQuery] = useState("");
  const [billFilter, setBillFilter] = useState<"all" | "due">("all");
  const [invoiceQuery, setInvoiceQuery] = useState("");
  const [invoiceStatus, setInvoiceStatus] = useState<"all" | "proforma" | "sent" | "paid" | "cancelled">("all");
  const [ledgerQuery, setLedgerQuery] = useState("");
  const [ledgerStatus, setLedgerStatus] = useState<"all" | "verified" | "rejected">("all");
  const loadInFlight = useRef(false);

  const load = useCallback(async () => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    setRefreshing(true);
    try {
      const [payments, folios] = await Promise.all([
        api<{
          queue: Payment[];
          ledger: Payment[];
          totals: { queueCount: number; queueAmount: number; verifiedAmount: number; rejectedCount: number; byChannel: Record<string, number> };
        }>("/api/desk/payments"),
        api<{
          bills: Bill[];
          invoices: Invoice[];
        }>("/api/desk/folios"),
      ]);
      setQueue(payments.queue);
      setLedger(payments.ledger);
      setTotals(payments.totals);
      setBills(folios.bills);
      setInvoices(folios.invoices);
      setUpdatedAt(new Date());
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not refresh payments and folios.");
    } finally {
      loadInFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const filteredQueue = useMemo(() => {
    const search = queueQuery.trim().toLowerCase();
    if (!search) return queue;
    return queue.filter((payment) =>
      [
        payment.booking?.reference ?? "",
        payment.booking?.guestName ?? "",
        payment.payerName ?? "",
        payment.payerPhone ?? "",
        payment.channel,
        payment.txnRef ?? "",
      ].some((value) => value.toLowerCase().includes(search)),
    );
  }, [queue, queueQuery]);

  const filteredBills = useMemo(() => {
    const search = billQuery.trim().toLowerCase();
    return bills.filter((bill) => {
      if (billFilter === "due" && bill.balanceDue <= 0) return false;
      if (!search) return true;
      return [
        bill.reference,
        bill.guestName,
        bill.roomNumber ?? "",
        bill.invoice?.invoiceNumber ?? "",
      ].some((value) => value.toLowerCase().includes(search));
    });
  }, [bills, billQuery, billFilter]);

  const filteredInvoices = useMemo(() => {
    const search = invoiceQuery.trim().toLowerCase();
    return invoices.filter((invoice) => {
      if (invoiceStatus === "proforma" && !["proforma", "sent"].includes(invoice.status.toLowerCase())) return false;
      if (!["all", "proforma"].includes(invoiceStatus) && invoice.status.toLowerCase() !== invoiceStatus) return false;
      if (!search) return true;
      return [invoice.invoiceNumber, invoice.bookingRef, invoice.guestName, invoice.status]
        .some((value) => value.toLowerCase().includes(search));
    });
  }, [invoices, invoiceQuery, invoiceStatus]);

  const filteredLedger = useMemo(() => {
    const search = ledgerQuery.trim().toLowerCase();
    return ledger.filter((payment) => {
      if (ledgerStatus !== "all" && payment.status !== ledgerStatus) return false;
      if (!search) return true;
      return [
        payment.booking?.reference ?? "",
        payment.booking?.guestName ?? "",
        payment.payerName ?? "",
        payment.payerPhone ?? "",
        payment.channel,
        payment.txnRef ?? "",
        payment.status,
      ].some((value) => value.toLowerCase().includes(search));
    });
  }, [ledger, ledgerQuery, ledgerStatus]);

  const run = async (label: string, work: () => Promise<unknown>) => {
    if (readOnly) return;
    setBusy(true);
    try {
      await work();
      await load();
      await onChanged();
      setToast(label);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "That action failed.");
    } finally {
      setBusy(false);
    }
  };

  const paymentAction = (id: string, action: string, extra: Record<string, unknown> = {}, label = "Payment updated.") =>
    run(label, () => api("/api/desk/payments", { method: "POST", body: JSON.stringify({ paymentId: id, action, ...extra }) }));
  const outstandingBalance = bills.reduce((sum, bill) => sum + bill.balanceDue, 0);
  const selectedCashBill = bills.find((bill) => bill.bookingId === cash.bookingId);
  const cashAmount = Number(cash.amount);
  const chargeQuantity = Number(charge.qty);
  const chargeUnitPrice = Number(charge.unitPrice);
  const chargeTotal = chargeQuantity > 0 && chargeUnitPrice > 0 ? chargeQuantity * chargeUnitPrice : 0;

  return (
    <div className="desk-money-workspace space-y-4">
      <section className="desk-money-overview" aria-labelledby="desk-money-overview-title">
        <div className="desk-money-overview-head">
          <div>
            <p className="desk-money-eyebrow">Finance overview</p>
            <h2 id="desk-money-overview-title">Payments and room balances</h2>
            <p>Review incoming payments, collect desk payments, and keep room bills accurate.</p>
          </div>
          <div className="desk-money-refresh">
            <span role="status">
              {refreshing && !updatedAt
                ? "Loading finance data…"
                : updatedAt
                  ? `Updated ${formatMalawi(updatedAt)} CAT`
                  : "Waiting for first refresh"}
            </span>
            <button className={BTN} type="button" disabled={refreshing || busy} onClick={() => void load()}>
              {refreshing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Refresh
            </button>
          </div>
        </div>
        <div className="desk-money-kpis" aria-label="Finance summary">
          <article>
            <span><CreditCard size={15} /> To verify</span>
            <strong>{totals.queueCount}</strong>
            <small>{money(totals.queueAmount)} awaiting review</small>
          </article>
          <article>
            <span><Receipt size={15} /> Open room bills</span>
            <strong>{bills.length}</strong>
            <small>Active folio records</small>
          </article>
          <article>
            <span><Wallet size={15} /> Balance outstanding</span>
            <strong>{money(outstandingBalance)}</strong>
            <small>Across open room bills</small>
          </article>
          <article>
            <span><Banknote size={15} /> Verified payments</span>
            <strong>{money(totals.verifiedAmount)}</strong>
            <small>{totals.rejectedCount} rejected claims</small>
          </article>
        </div>
        <div className="desk-money-channels">
          <span>Verified by method</span>
          {Object.entries(totals.byChannel).length > 0
            ? Object.entries(totals.byChannel)
              .sort((left, right) => right[1] - left[1])
              .map(([channel, amount]) => (
                <span key={channel}>{channel.replaceAll("_", " ")} <strong>{money(amount)}</strong></span>
              ))
            : <small>No verified payments recorded yet.</small>}
        </div>
      </section>

      {loadError && <p className="desk-money-error" role="alert">Finance data could not be refreshed: {loadError}</p>}

      <nav className="desk-money-shortcuts" aria-label="Finance sections">
        <a href="#desk-money-queue">Verify payments <span>{queue.length}</span></a>
        {!readOnly && <a href="#desk-money-record">Record payment</a>}
        <a href="#desk-money-folios">Room bills <span>{bills.length}</span></a>
        {!readOnly && isAdmin && <a href="#desk-money-charge">Post a charge</a>}
        <a href="#desk-money-invoices">Invoices <span>{invoices.length}</span></a>
        <a href="#desk-money-ledger">Payment ledger</a>
      </nav>

      <section id="desk-money-queue" className={`${CARD} desk-money-panel`}>
        <div className="desk-money-section-heading">
          <div>
            <h3>Payments to verify</h3>
            <p>Check each guest claim against the payment provider before confirming it.</p>
          </div>
          <label className="desk-money-search">
            <Search size={15} aria-hidden="true" />
            <input aria-label="Search payments to verify" placeholder="Guest, phone, booking or reference" value={queueQuery} onChange={(event) => setQueueQuery(event.target.value)} />
            {queueQuery && <button type="button" aria-label="Clear payment search" onClick={() => setQueueQuery("")}><X size={14} /></button>}
          </label>
        </div>
        <div className="desk-money-section-meta">
          <span>{filteredQueue.length} shown · {queue.length} awaiting verification</span>
          <span>{money(totals.queueAmount)} claimed</span>
        </div>
        <div className="space-y-2">
          {queue.length === 0 && <p className="desk-money-empty"><CheckCircle2 size={16} /> The verification queue is clear.</p>}
          {queue.length > 0 && filteredQueue.length === 0 && <p className="desk-money-empty">No payment claims match that search.</p>}
          {filteredQueue.map((payment) => (
            <div key={payment.id} className="desk-money-payment-card rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">
                    {money(payment.amount)} · {payment.channel.replace("_", " ")}
                    {payment.txnRef ? ` · ref ${payment.txnRef}` : ""}
                  </p>
                  <p className="text-[11px] text-white/70">
                    {payment.booking ? `${payment.booking.reference} · ${payment.booking.guestName}` : "unlinked"} ·{" "}
                    {payment.payerName ?? "—"} {payment.payerPhone ? `· ${payment.payerPhone}` : ""}
                  </p>
                  {payment.booking && (
                    <p className="text-[11px] text-white/55">
                      booking total {money(payment.booking.totalAmount)} · paid {money(payment.booking.amountPaid)}
                    </p>
                  )}
                  <p className="text-[11px] text-white/55">Claimed {formatMalawi(payment.createdAt, { withYear: true })} CAT</p>
                </div>
                {!readOnly && isAdmin && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      className={BTN_PRIMARY}
                      disabled={busy}
                      onClick={() =>
                        paymentAction(
                          payment.id,
                          "verify",
                          {},
                          "Payment verified — the booking updated and may have auto-confirmed.",
                        )
                      }
                    >
                      Verify
                    </button>
                    <button className={BTN_DANGER} disabled={busy} onClick={() => setRejectFor(payment.id)}>
                      Reject
                    </button>
                  </div>
                )}
                {!readOnly && !isAdmin && (
                  <p className="text-[10px] text-white/45">Admin verifies and rejects claims — escalate it at the desk.</p>
                )}
              </div>
              {rejectFor === payment.id && (
                <div className="desk-money-reject-row mt-2 flex flex-wrap gap-2">
                  <input
                    className={`${INPUT} max-w-[320px]`}
                    aria-label="Reason for rejecting payment"
                    placeholder="Reason for rejection (required and logged)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button
                    className={BTN_DANGER}
                    disabled={busy || !reason.trim()}
                    onClick={async () => {
                      await paymentAction(payment.id, "reject", { reason }, "Payment claim rejected.");
                      setRejectFor(null);
                      setReason("");
                    }}
                  >
                    Confirm rejection
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
      {!readOnly && (
        <section id="desk-money-record" className={`${CARD} desk-money-panel`}>
          <div className="desk-money-section-heading">
            <div>
              <h3>Record a payment received</h3>
              <p>Choose the guest account and record the amount and payment method. This updates the booking balance.</p>
            </div>
          </div>
          <div className="desk-money-form-grid">
            <label>
              <span>Booking and guest</span>
              <select
                className={INPUT}
                aria-label="Booking and guest for payment"
                value={cash.bookingId}
                onChange={(e) => setCash({ ...cash, bookingId: e.target.value })}
              >
                <option value="">Choose a booking…</option>
                {bills.map((bill) => (
                  <option key={bill.bookingId} value={bill.bookingId}>
                    {bill.reference} · {bill.guestName} · balance {money(bill.balanceDue)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Amount received (MWK)</span>
              <input
                className={INPUT}
                aria-label="Payment amount in MWK"
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                placeholder="e.g. 50,000"
                value={cash.amount}
                onChange={(e) => setCash({ ...cash, amount: e.target.value })}
              />
            </label>
            <label>
              <span>Payment method</span>
              <select
                className={INPUT}
                aria-label="Payment method"
                value={cash.channel}
                onChange={(e) => setCash({ ...cash, channel: e.target.value })}
              >
                <option value="cash">Cash</option>
                <option value="m_pesa">M-Pesa</option>
                <option value="airtel_money">Airtel Money</option>
                <option value="tnm_mpamba">TNM Mpamba</option>
                <option value="bank">Bank transfer</option>
                <option value="card">Card</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>
              <span>Transaction reference <small>(optional)</small></span>
              <input
                className={INPUT}
                aria-label="Transaction reference (optional)"
                placeholder="Receipt or provider reference"
                value={cash.txnRef}
                onChange={(e) => setCash({ ...cash, txnRef: e.target.value })}
              />
            </label>
          </div>
          <div className="desk-money-form-footer">
            <p>
              {selectedCashBill
                ? `Current balance: ${money(selectedCashBill.balanceDue)}${cashAmount > 0 ? ` · After this entry: ${money(Math.max(0, selectedCashBill.balanceDue - Math.round(cashAmount)))}` : ""}`
                : "Select a booking to see its current balance."}
            </p>
            <button
              className={BTN_PRIMARY}
              disabled={busy || !cash.bookingId || !Number.isFinite(cashAmount) || cashAmount <= 0}
              onClick={() =>
                run("Payment recorded and the booking updated.", async () => {
                  await api("/api/desk/payments", {
                    method: "POST",
                    body: JSON.stringify({ action: "record_cash", ...cash, amount: Number(cash.amount) }),
                  });
                  setCash({ bookingId: "", amount: "", channel: "cash", txnRef: "" });
                })
              }
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />} Record payment
            </button>
          </div>
        </section>
      )}
      <section id="desk-money-folios" className={`${CARD} desk-money-panel`}>
        <div className="desk-money-section-heading">
          <div>
            <h3>Open room bills</h3>
            <p>Review each active folio, payments received, and its remaining balance.</p>
          </div>
          <label className="desk-money-search">
            <Search size={15} aria-hidden="true" />
            <input aria-label="Search room bills" placeholder="Guest, room, booking or invoice" value={billQuery} onChange={(event) => setBillQuery(event.target.value)} />
            {billQuery && <button type="button" aria-label="Clear room bill search" onClick={() => setBillQuery("")}><X size={14} /></button>}
          </label>
        </div>
        <div className="desk-money-filter-row">
          <div className="desk-money-filter-chips" role="group" aria-label="Filter room bills">
            <button type="button" aria-pressed={billFilter === "all"} onClick={() => setBillFilter("all")}>All open <span>{bills.length}</span></button>
            <button type="button" aria-pressed={billFilter === "due"} onClick={() => setBillFilter("due")}>Balance due <span>{bills.filter((bill) => bill.balanceDue > 0).length}</span></button>
          </div>
          <span className="desk-money-result-count">{filteredBills.length} shown · {money(outstandingBalance)} outstanding</span>
        </div>
        <div className="space-y-2">
          {bills.length === 0 && <p className="desk-money-empty">No open room bills right now.</p>}
          {bills.length > 0 && filteredBills.length === 0 && <p className="desk-money-empty">No room bills match those filters.</p>}
          {filteredBills.map((bill) => (
            <div key={bill.bookingId} className="desk-money-bill-card rounded border border-white/10 bg-black/20 p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="desk-money-bill-details">
                  <div className="desk-money-bill-heading">
                    <p className="font-bold">
                      {bill.roomNumber ? `Room ${bill.roomNumber}` : "No room assigned"} · {bill.guestName}
                    </p>
                    <span>{bill.reference}</span>
                  </div>
                  <p className="desk-money-bill-meta">
                    {bill.checkIn} → {bill.checkOut} · {bill.status.replaceAll("_", " ")}
                    {bill.invoice ? ` · ${bill.invoice.invoiceNumber} (${bill.invoice.status})` : " · no invoice yet"}
                  </p>
                  <div className="desk-money-bill-totals">
                    <span>Bill <strong>{money(bill.totals.total)}</strong></span>
                    <span>Paid <strong>{money(bill.amountPaid)}</strong></span>
                    <span className={bill.balanceDue > 0 ? "has-balance" : ""}>Balance <strong>{money(bill.balanceDue)}</strong></span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button className={BTN} onClick={() => setOpenBill(openBill === bill.bookingId ? null : bill.bookingId)}>
                    {openBill === bill.bookingId ? "Hide lines" : `Show ${bill.totals.openCount} lines`}
                  </button>
                  <a className={BTN} href={`/api/invoices/${bill.reference}`} target="_blank" rel="noreferrer">
                    Invoice PDF
                  </a>
                  {!readOnly && isAdmin && (
                    <button
                      className={BTN}
                      disabled={busy}
                      onClick={() =>
                        run("Invoice regenerated from the folio.", () =>
                          api("/api/desk/folios", {
                            method: "POST",
                            body: JSON.stringify({ action: "regenerate_invoice", bookingId: bill.bookingId }),
                          }),
                        )
                      }
                    >
                      Regenerate invoice
                    </button>
                  )}
                </div>
              </div>

              {openBill === bill.bookingId && (
                <div className="desk-money-table-scroll">
                  <table className="mt-2 w-full text-[11px]">
                    <thead>
                      <tr className="text-left text-white/45">
                        <th className="py-1">Line item</th>
                        <th>Category</th>
                        <th className="text-right">Amount</th>
                        <th>Status</th>
                        {!readOnly && isAdmin && <th><span className="sr-only">Actions</span></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {bill.items.map((item) => (
                        <tr key={item.id} className="border-t border-white/5">
                          <td className="py-1">
                            {item.description}
                            {item.qty > 1 ? ` ×${item.qty}` : ""}
                            {item.voidReason ? ` (void: ${item.voidReason})` : ""}
                          </td>
                          <td>{item.category.replaceAll("_", " ")}</td>
                          <td className="text-right">{money(item.amount)}</td>
                          <td>{item.status}</td>
                          {!readOnly && isAdmin && (
                            <td className="text-right">
                              {item.status === "open" && (
                                <button
                                  className={BTN_DANGER}
                                  disabled={busy}
                                  onClick={() => {
                                    const why = window.prompt(`Why void "${item.description}"? (recorded in the audit log)`);
                                    if (!why?.trim()) return;
                                    void run("Line voided with the reason recorded.", () =>
                                      api("/api/desk/folios", {
                                        method: "POST",
                                        body: JSON.stringify({ action: "void_item", itemId: item.id, reason: why }),
                                      }),
                                    );
                                  }}
                                >
                                  Void
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
      {!readOnly && isAdmin && (
        <section id="desk-money-charge" className={`${CARD} desk-money-panel`}>
          <div className="desk-money-section-heading">
            <div>
              <h3>Post a charge to a room bill</h3>
              <p>Add extras, late check-out, damage, or an adjustment to the selected guest folio.</p>
            </div>
          </div>
          <div className="desk-money-form-grid desk-money-charge-grid">
            <label>
              <span>Booking and guest</span>
              <select className={INPUT} aria-label="Booking for new room charge" value={charge.bookingId} onChange={(e) => setCharge({ ...charge, bookingId: e.target.value })}>
                <option value="">Choose a booking…</option>
                {bills.map((bill) => (
                  <option key={bill.bookingId} value={bill.bookingId}>
                    {bill.reference} · {bill.guestName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Charge category</span>
              <select className={INPUT} aria-label="Charge category" value={charge.category} onChange={(e) => setCharge({ ...charge, category: e.target.value })}>
                <option value="extras">Extras</option>
                <option value="late_checkout">Late check-out</option>
                <option value="damage">Damage</option>
                <option value="adjustment">Adjustment</option>
              </select>
            </label>
            <label className="desk-money-charge-description">
              <span>What is the charge for?</span>
              <input className={INPUT} aria-label="Charge description" placeholder="For example, airport transfer" value={charge.description} onChange={(e) => setCharge({ ...charge, description: e.target.value })} />
            </label>
            <label>
              <span>Quantity</span>
              <input className={INPUT} aria-label="Charge quantity" type="number" min="1" step="1" value={charge.qty} onChange={(e) => setCharge({ ...charge, qty: e.target.value })} />
            </label>
            <label>
              <span>Price per item (MWK)</span>
              <input className={INPUT} aria-label="Charge unit price in MWK" type="number" min="1" step="1" placeholder="e.g. 10,000" value={charge.unitPrice} onChange={(e) => setCharge({ ...charge, unitPrice: e.target.value })} />
            </label>
          </div>
          <div className="desk-money-form-footer">
            <p>{chargeTotal > 0 ? `Charge total: ${money(chargeTotal)}` : "Choose a booking and enter a description, quantity, and price."}</p>
            <button
              className={BTN_PRIMARY}
              disabled={busy || !charge.bookingId || !charge.description.trim() || !Number.isFinite(chargeTotal) || chargeTotal <= 0}
              onClick={() =>
                run("Charge posted to the room bill.", async () => {
                  const bill = bills.find((b) => b.bookingId === charge.bookingId);
                  await api("/api/desk/folios", {
                    method: "POST",
                    body: JSON.stringify({
                      action: "add_charge",
                      bookingId: charge.bookingId,
                      roomNumber: bill?.roomNumber ?? undefined,
                      category: charge.category,
                      description: charge.description,
                      qty: Number(charge.qty) || 1,
                      unitPrice: Number(charge.unitPrice) || 0,
                    }),
                  });
                  setCharge({ bookingId: "", category: "extras", description: "", qty: "1", unitPrice: "" });
                })
              }
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <FileText size={14} />} Post charge
            </button>
          </div>
        </section>
      )}

      <section id="desk-money-invoices" className={`${CARD} desk-money-panel`}>
        <div className="desk-money-section-heading">
          <div>
            <h3>Invoices and receipts</h3>
            <p>Find a guest invoice, review its balance, and open the printable document.</p>
          </div>
          <label className="desk-money-search">
            <Search size={15} aria-hidden="true" />
            <input aria-label="Search finance invoices" placeholder="Guest, invoice number or booking" value={invoiceQuery} onChange={(event) => setInvoiceQuery(event.target.value)} />
            {invoiceQuery && <button type="button" aria-label="Clear invoice search" onClick={() => setInvoiceQuery("")}><X size={14} /></button>}
          </label>
        </div>
        <div className="desk-money-filter-row">
          <div className="desk-money-filter-chips" role="group" aria-label="Filter finance invoices by status">
            {(["all", "proforma", "paid", "cancelled"] as const).map((status) => (
              <button key={status} type="button" aria-pressed={invoiceStatus === status} onClick={() => setInvoiceStatus(status)}>
                {status === "all" ? "All invoices" : status === "proforma" ? "Awaiting payment" : status === "paid" ? "Paid" : "Cancelled"}
                <span>{status === "all" ? invoices.length : status === "proforma"
                  ? invoices.filter((invoice) => ["proforma", "sent"].includes(invoice.status.toLowerCase())).length
                  : invoices.filter((invoice) => invoice.status.toLowerCase() === status).length}</span>
              </button>
            ))}
          </div>
          <span className="desk-money-result-count">{filteredInvoices.length} shown · {invoices.length} total</span>
        </div>
        <div className="desk-money-record-list">
          {invoices.length === 0 && <p className="desk-money-empty">No invoices issued yet.</p>}
          {invoices.length > 0 && filteredInvoices.length === 0 && <p className="desk-money-empty">No invoices match those filters.</p>}
          {filteredInvoices.map((invoice) => (
            <article key={invoice.id} className="desk-money-record-row">
              <div className="desk-money-record-main">
                <div>
                  <strong>{invoice.invoiceNumber}</strong>
                  <span className={`desk-money-status desk-money-status--${invoice.status}`}>{invoice.status === "cancelled" ? "Cancelled" : invoice.balanceDue <= 0 ? "Paid" : invoice.amountPaid > 0 ? "Partially paid" : "Awaiting payment"}</span>
                </div>
                <p>{invoice.guestName} · {invoice.bookingRef}</p>
                <small>Created {formatMalawi(invoice.createdAt, { withYear: true })} CAT</small>
              </div>
              <div className="desk-money-record-amounts">
                <span>Total <strong>{money(invoice.totalAmount)}</strong></span>
                <span>Paid <strong>{money(invoice.amountPaid)}</strong></span>
                <span>Due <strong>{money(invoice.balanceDue)}</strong></span>
              </div>
              <a className={BTN} href={`/api/invoices/${invoice.bookingRef}`} target="_blank" rel="noreferrer">
                <FileText size={14} /> Open PDF
              </a>
            </article>
          ))}
        </div>
      </section>

      <section id="desk-money-ledger" className={`${CARD} desk-money-panel`}>
        <div className="desk-money-section-heading">
          <div>
            <h3>Payment ledger</h3>
            <p>Verified payments and rejected claims, with the recorded method and reference.</p>
          </div>
          <label className="desk-money-search">
            <Search size={15} aria-hidden="true" />
            <input aria-label="Search payment ledger" placeholder="Guest, phone, booking or reference" value={ledgerQuery} onChange={(event) => setLedgerQuery(event.target.value)} />
            {ledgerQuery && <button type="button" aria-label="Clear ledger search" onClick={() => setLedgerQuery("")}><X size={14} /></button>}
          </label>
        </div>
        <div className="desk-money-filter-row">
          <div className="desk-money-filter-chips" role="group" aria-label="Filter payment ledger by status">
            {(["all", "verified", "rejected"] as const).map((status) => (
              <button key={status} type="button" aria-pressed={ledgerStatus === status} onClick={() => setLedgerStatus(status)}>
                {status === "all" ? "All activity" : status}
                <span>{status === "all" ? ledger.length : ledger.filter((payment) => payment.status === status).length}</span>
              </button>
            ))}
          </div>
          <span className="desk-money-result-count">{filteredLedger.length} shown · {ledger.length} total</span>
        </div>
        <div className="desk-money-record-list">
          {ledger.length === 0 && <p className="desk-money-empty">No payment activity has been recorded yet.</p>}
          {ledger.length > 0 && filteredLedger.length === 0 && <p className="desk-money-empty">No ledger entries match those filters.</p>}
          {filteredLedger.map((payment) => (
            <article key={payment.id} className="desk-money-record-row">
              <div className="desk-money-record-main">
                <div>
                  <strong>{money(payment.amount)} · {payment.channel.replaceAll("_", " ")}</strong>
                  <span className={`desk-money-status desk-money-status--${payment.status}`}>{payment.status}</span>
                </div>
                <p>{payment.booking ? `${payment.booking.guestName} · ${payment.booking.reference}` : `${payment.payerName ?? "Unlinked payment"}${payment.payerPhone ? ` · ${payment.payerPhone}` : ""}`}</p>
                <small>{formatMalawi(payment.createdAt, { withYear: true })} CAT{payment.txnRef ? ` · Ref ${payment.txnRef}` : ""}</small>
                {payment.rejectedReason && <small className="desk-money-rejected-reason">Reason: {payment.rejectedReason}</small>}
              </div>
              <div className="desk-money-record-audit">
                {payment.verifiedByLabel ? `Recorded by ${payment.verifiedByLabel}` : "No verifier recorded"}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
