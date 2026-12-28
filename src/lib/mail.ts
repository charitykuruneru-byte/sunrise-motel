// Single place that decides which public domain goes into emails
// (guest track links, manager portal links). Reads the public address from
// PUBLIC_APP_URL (preferred, not NEXT_PUBLIC_ so secrets stay server-side),
// falls back to NEXT_PUBLIC_APP_URL, then to the host Vercel itself reports,
// and never returns localhost on a hosted deployment.
import { settings } from "@/lib/settings";

/** Hosts that are correct while developing and wrong in a link a guest receives. */
const LOCAL_HOSTNAME = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;

/**
 * Turn a candidate into an origin, or `null` if it must not go in an email.
 *
 * Exported because invitations resolve their host through it too (see
 * `appOrigin` in src/lib/invitation-email.ts) — one rule, not two.
 *
 * A relative or malformed value is not usable, and localhost is only usable while
 * developing. Returning `null` (rather than throwing or passing the value on) lets
 * the caller try the next candidate, so a mistyped setting costs a wrong host at
 * worst and never an email that fails to send.
 */
export function publicOriginCandidate(value: string | undefined | null): string | null {
  const raw = (value ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (LOCAL_HOSTNAME.test(url.hostname) && process.env.NODE_ENV === "production") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * The public origin for links that leave the building.
 *
 * Order: PUBLIC_APP_URL → NEXT_PUBLIC_APP_URL → the host Vercel reports for this
 * project → the current request's own host → the one dev port.
 *
 * The Vercel entries matter. With no PUBLIC_APP_URL at all this used to fall
 * straight through to the request host, which on a preview build is the throwaway
 * deployment URL — right for that build, wrong for a link that outlives it.
 * `VERCEL_PROJECT_PRODUCTION_URL` is the project's stable production domain.
 *
 * What this cannot do: tell a *well-formed* host that no longer resolves from a
 * good one. A dead Cloudflare quick tunnel is exactly that case — the shape this
 * bug took — so PUBLIC_APP_URL has to be corrected or cleared when a tunnel dies.
 * That is precisely what happened: a stale quick-tunnel name sat in the setting
 * and every invitation built from it pointed nowhere.
 */
export function publicBaseUrl(request?: Request) {
  const candidates = [
    process.env.PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "",
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
    request?.url,
  ];
  for (const candidate of candidates) {
    const origin = publicOriginCandidate(candidate);
    if (origin) return origin;
  }
  return "http://localhost:3112";
}

export function guestAppDownloadUrl(request?: Request) {
  return `${publicBaseUrl(request)}/download#guest-app`;
}

export type MailAttachment = { filename: string; content: Buffer; contentType: string };

export async function sendMail(opts: {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  attachments?: MailAttachment[];
}) {
  // Credentials come from the environment when they are there, and from the
  // database otherwise (src/lib/settings.ts) — so a deployment can be given a
  // mailbox without anyone editing a hosting dashboard.
  const config = await settings(
    "RESEND_API_KEY",
    "EMAIL_FROM",
    "SMTP_FROM",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_SECURE",
    "SMTP_USER",
    "SMTP_PASS",
    "FROM_NAME",
    "FROM_EMAIL",
  );
  const resendKey = config.RESEND_API_KEY;
  if (resendKey) {
    const from = config.EMAIL_FROM || config.SMTP_FROM || "Sunrise Motel <noreply@sunrisemotel.mw>";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: Array.isArray(opts.to) ? opts.to : [opts.to],
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        reply_to: opts.replyTo,
        attachments: opts.attachments?.map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content.toString("base64"),
          content_type: attachment.contentType,
        })),
      }),
    });
    if (!response.ok) return { sent: false as const, reason: `Resend rejected the email (HTTP ${response.status}). Check the API key, sender domain and recipient.` };
    // Resend's own id — the receipt a human can quote when chasing a missing email.
    const receipt = (await response.json().catch(() => ({}))) as { id?: string };
    return { sent: true as const, messageId: receipt.id ?? null };
  }

  const host = config.SMTP_HOST;
  const user = config.SMTP_USER;
  const pass = config.SMTP_PASS;
  if (!host || !user || !pass) {
    return {
      sent: false as const,
      reason:
        "Email is not configured (set RESEND_API_KEY or SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM).",
    };
  }
  const transporter = await smtpTransport({
    host,
    port: Number(config.SMTP_PORT || 587),
    secure: config.SMTP_SECURE === "true",
    user,
    pass,
  });
  const from =
    config.SMTP_FROM ||
    (config.FROM_NAME && config.FROM_EMAIL
      ? `${config.FROM_NAME} <${config.FROM_EMAIL}>`
      : `Sunrise Motel <${user}>`);
  try {
    const info = (await sendWithRetry(transporter, {
      from,
      to: Array.isArray(opts.to) ? opts.to.join(", ") : opts.to,
      replyTo: opts.replyTo,
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      attachments: opts.attachments,
    })) as { messageId?: string; response?: string } | undefined;
    // `response` is the mail server's own words — Gmail's "250 2.0.0 OK … - gsmtp"
    // means it accepted and queued the message. Kept, because "we sent it" and "the
    // server took it" are different claims, and only the second one is evidence.
    return { sent: true as const, messageId: info?.messageId ?? null, smtpResponse: info?.response ?? null };
  } catch (error) {
    // A delivery hiccup must never break a booking, an invoice email or a
    // manager action — the failure comes back in the same { sent:false, reason }
    // shape as an unconfigured mailbox, and every caller already shows `reason`.
    const code = (error as { code?: string }).code ?? "";
    const response = (error as { response?: string }).response ?? "";
    return {
      sent: false as const,
      reason: `SMTP delivery failed${code ? ` (${code})` : ""}${response ? `: ${response}` : ""}. Check SMTP_USER / SMTP_PASS and the account's sending limits.`,
    };
  }
}

type SmtpSender = { sendMail: (message: unknown) => Promise<unknown> };

// One pooled SMTP session per process. A single booking sends the guest
// confirmation AND the staff alert back to back, and Gmail resets the
// connection when a fresh TLS session is opened for every message — which is
// how an email that the app believed it sent can silently vanish. Pooling keeps
// the burst on one connection; the retry covers a connection the server dropped
// while it sat idle.
let smtpTransportCache: { fingerprint: string; transport: SmtpSender } | null = null;

const RETRYABLE_SMTP_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "ESOCKET", "ECONNECTION", "EPIPE", "EAI_AGAIN"]);

async function smtpTransport(options: { host: string; port: number; secure: boolean; user: string; pass: string }): Promise<SmtpSender> {
  const { host, port, secure, user, pass } = options;
  const fingerprint = `${host}|${port}|${secure}|${user}`;
  if (smtpTransportCache && smtpTransportCache.fingerprint === fingerprint) return smtpTransportCache.transport;
  const mod = (await import("nodemailer")) as unknown as {
    default?: { createTransport: (...args: unknown[]) => SmtpSender };
    createTransport: (...args: unknown[]) => SmtpSender;
  };
  const nodemailer = mod.default ?? mod;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    pool: true,
    maxConnections: 1,
    maxMessages: 100,
    // Without these a dead SMTP server can hang a request until the platform kills it.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  smtpTransportCache = { fingerprint, transport };
  return transport;
}

async function sendWithRetry(transport: SmtpSender, message: unknown) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await transport.sendMail(message);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (attempt >= 2 || !RETRYABLE_SMTP_CODES.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
}

export async function sendInvoiceEmail(to: string, subject: string, html: string, pdf: Uint8Array, filename: string, text?: string) {
  return sendMail({ to, subject, html, text, attachments: [{ filename, content: Buffer.from(pdf), contentType: "application/pdf" }] });
}

type CorporateEmailItem = { description: string; amount: number };

function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]!);
}

function corporateEmailMoney(amount: number) {
  return `MWK ${Math.round(amount).toLocaleString("en-US")}`;
}

function corporateEmailDate(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Blantyre" }).format(date);
}

function corporateEmailRow(label: string, value: string) {
  return `<tr><td style="padding:9px 10px;color:#6b6259;border-bottom:1px solid #eee8df">${escapeEmailHtml(label)}</td><td style="padding:9px 10px;color:#25211e;font-weight:700;text-align:right;border-bottom:1px solid #eee8df">${escapeEmailHtml(value)}</td></tr>`;
}

function corporateEmailShell(title: string, preheader: string, content: string) {
  return `
  <div style="margin:0;padding:24px 12px;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#25211e">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeEmailHtml(preheader)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:640px;margin:0 auto;border-collapse:collapse">
      <tr><td style="padding:24px 28px;background:#191714;border-radius:14px 14px 0 0">
        <p style="margin:0;color:#edaa58;font-size:11px;font-weight:700;letter-spacing:2px">SUNRISE MOTEL · AREA 5, LILONGWE</p>
        <h1 style="margin:12px 0 0;color:#fff;font-family:Georgia,serif;font-size:27px;font-weight:400;line-height:1.2">${escapeEmailHtml(title)}</h1>
      </td></tr>
      <tr><td style="padding:26px 28px;background:#fff;border:1px solid #e8e1d8;border-top:0">${content}</td></tr>
      <tr><td style="padding:18px 28px;background:#faf8f4;border:1px solid #e8e1d8;border-top:0;border-radius:0 0 14px 14px;color:#71685f;font-size:12px;line-height:1.6">
        <strong style="color:#403a34">Sunrise Motel</strong> · Area 5, Lilongwe<br>
        Front desk: <a href="tel:+265998688332" style="color:#8e531f;text-decoration:none">+265 998 688 332</a><br>
        When you are here, you are family.
      </td></tr>
    </table>
  </div>`;
}

export function corporateQuoteReceivedEmail(opts: {
  companyName: string;
  contactName: string;
  quoteNumber: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  roomsCount: number;
  guestsCount: number;
  validUntil: Date;
  items: CorporateEmailItem[];
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  taxInclusive: boolean;
}) {
  const items = opts.items.map((item) =>
    `<tr><td style="padding:9px 10px;border-bottom:1px solid #eee8df">${escapeEmailHtml(item.description)}</td><td style="padding:9px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid #eee8df">${corporateEmailMoney(item.amount)}</td></tr>`,
  ).join("");
  const title = "We have received your corporate request";
  const html = corporateEmailShell(title, `Request ${opts.quoteNumber} received. Our team will review it and follow up by email.`, `
    <p style="margin:0 0 12px;font-size:15px">Dear ${escapeEmailHtml(opts.contactName)},</p>
    <p style="margin:0 0 18px;color:#5f574f;font-size:14px;line-height:1.65">Thank you for contacting Sunrise Motel on behalf of <strong>${escapeEmailHtml(opts.companyName)}</strong>. Your corporate accommodation request has been received and is now waiting for our team to review.</p>
    <div style="margin:0 0 22px;padding:14px 16px;border:1px solid #ead8c2;border-radius:10px;background:#fbf6ef">
      <div style="color:#8e531f;font-size:10px;font-weight:700;letter-spacing:1.5px">REQUEST REFERENCE</div>
      <div style="margin-top:5px;font-family:Georgia,serif;font-size:21px;font-weight:700">${escapeEmailHtml(opts.quoteNumber)}</div>
    </div>
    <h2 style="margin:0 0 8px;font-size:15px">Stay overview</h2>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:13px">
      ${corporateEmailRow("Company", opts.companyName)}
      ${corporateEmailRow("Stay dates", `${corporateEmailDate(opts.checkIn)} – ${corporateEmailDate(opts.checkOut)}`)}
      ${corporateEmailRow("Length of stay", `${opts.nights} night${opts.nights === 1 ? "" : "s"}`)}
      ${corporateEmailRow("Rooms requested", String(opts.roomsCount))}
      ${corporateEmailRow("Guests", String(opts.guestsCount))}
      ${corporateEmailRow("Estimate valid until", corporateEmailDate(opts.validUntil))}
    </table>
    <h2 style="margin:22px 0 8px;font-size:15px">Requested accommodation and meals</h2>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:13px">
      <thead><tr><th align="left" style="padding:8px 10px;background:#f7f4ef;color:#645b52;font-size:11px">ITEM</th><th align="right" style="padding:8px 10px;background:#f7f4ef;color:#645b52;font-size:11px">ESTIMATE</th></tr></thead>
      <tbody>${items}</tbody>
      <tbody>
        ${corporateEmailRow("Subtotal", corporateEmailMoney(opts.subtotal))}
        ${corporateEmailRow(opts.taxInclusive ? "VAT included" : "VAT", corporateEmailMoney(opts.taxAmount))}
        <tr><td style="padding:12px 10px;border-top:2px solid #d8c6ad;font-size:14px;font-weight:700">Estimated total</td><td style="padding:12px 10px;border-top:2px solid #d8c6ad;text-align:right;font-size:15px;font-weight:700;white-space:nowrap">${corporateEmailMoney(opts.totalAmount)}</td></tr>
      </tbody>
    </table>
    <div style="margin-top:22px;padding:15px 16px;border-radius:10px;background:#f6f5f2">
      <h2 style="margin:0 0 7px;font-size:14px">What happens next</h2>
      <p style="margin:0;color:#5f574f;font-size:13px;line-height:1.65">A manager will check availability and review your requirements. We will email you with the next steps. This estimate is not a booking: no rooms are held and no payment is due while your request is under review.</p>
    </div>
    <p style="margin:20px 0 0;color:#71685f;font-size:12px;line-height:1.6">If any details need correcting, reply to this email or call our front desk and quote <strong>${escapeEmailHtml(opts.quoteNumber)}</strong>.</p>
  `);
  const text = [
    `Dear ${opts.contactName},`,
    "",
    `We received the corporate accommodation request for ${opts.companyName}. Reference: ${opts.quoteNumber}.`,
    `Stay: ${opts.checkIn} to ${opts.checkOut} (${opts.nights} nights). Rooms: ${opts.roomsCount}. Guests: ${opts.guestsCount}.`,
    `Estimated total: ${corporateEmailMoney(opts.totalAmount)} (subtotal ${corporateEmailMoney(opts.subtotal)}, VAT ${corporateEmailMoney(opts.taxAmount)}).`,
    `Estimate valid until ${corporateEmailDate(opts.validUntil)}.`,
    "",
    "Our team will review availability and your requirements, then email you with next steps. This estimate is not a booking; no rooms are held and no payment is due while your request is under review.",
    "",
    "Sunrise Motel, Area 5, Lilongwe · Front desk: +265 998 688 332",
  ].join("\n");
  return { html, text };
}

export function corporateInvoiceEmail(opts: {
  companyName: string;
  invoiceNumber: string;
  quoteNumber: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  items: CorporateEmailItem[];
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
}) {
  const balanceDue = Math.max(0, opts.totalAmount - opts.amountPaid);
  const rows = opts.items.map((item) =>
    `<tr><td style="padding:9px 10px;border-bottom:1px solid #eee8df">${escapeEmailHtml(item.description)}</td><td style="padding:9px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid #eee8df">${corporateEmailMoney(item.amount)}</td></tr>`,
  ).join("");
  const title = "Your corporate invoice is attached";
  const html = corporateEmailShell(title, `Invoice ${opts.invoiceNumber} for corporate request ${opts.quoteNumber}.`, `
    <p style="margin:0 0 12px;font-size:15px">Dear ${escapeEmailHtml(opts.companyName)},</p>
    <p style="margin:0 0 18px;color:#5f574f;font-size:14px;line-height:1.65">Please find your itemized pro-forma invoice attached as a PDF. The details below are for your records.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:13px">
      ${corporateEmailRow("Invoice number", opts.invoiceNumber)}
      ${corporateEmailRow("Corporate request", opts.quoteNumber)}
      ${corporateEmailRow("Stay dates", `${corporateEmailDate(opts.checkIn)} – ${corporateEmailDate(opts.checkOut)}`)}
      ${corporateEmailRow("Length of stay", `${opts.nights} night${opts.nights === 1 ? "" : "s"}`)}
    </table>
    <h2 style="margin:22px 0 8px;font-size:15px">Invoice summary</h2>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:13px">
      <thead><tr><th align="left" style="padding:8px 10px;background:#f7f4ef;color:#645b52;font-size:11px">ITEM</th><th align="right" style="padding:8px 10px;background:#f7f4ef;color:#645b52;font-size:11px">AMOUNT</th></tr></thead>
      <tbody>${rows}</tbody>
      <tbody>
        ${corporateEmailRow("Subtotal", corporateEmailMoney(opts.subtotal))}
        ${corporateEmailRow("VAT", corporateEmailMoney(opts.taxAmount))}
        ${corporateEmailRow("Paid", corporateEmailMoney(opts.amountPaid))}
        <tr><td style="padding:12px 10px;border-top:2px solid #d8c6ad;font-size:14px;font-weight:700">Balance due</td><td style="padding:12px 10px;border-top:2px solid #d8c6ad;text-align:right;font-size:15px;font-weight:700;white-space:nowrap">${corporateEmailMoney(balanceDue)}</td></tr>
      </tbody>
    </table>
    <div style="margin-top:22px;padding:15px 16px;border-radius:10px;background:#f6f5f2;color:#5f574f;font-size:13px;line-height:1.65">
      This is a pro-forma invoice and does not confirm or hold rooms. Sunrise Motel must confirm availability and final booking terms before the stay. Please reply to this email or call the front desk if you need help.
    </div>
  `);
  const text = [
    `Dear ${opts.companyName},`,
    "",
    `Attached is pro-forma invoice ${opts.invoiceNumber} for corporate request ${opts.quoteNumber}.`,
    `Stay: ${opts.checkIn} to ${opts.checkOut} (${opts.nights} nights).`,
    `Total: ${corporateEmailMoney(opts.totalAmount)} · Paid: ${corporateEmailMoney(opts.amountPaid)} · Balance due: ${corporateEmailMoney(balanceDue)}.`,
    "",
    "This invoice does not confirm or hold rooms. Sunrise Motel must confirm availability and final booking terms before the stay.",
    "Front desk: +265 998 688 332",
  ].join("\n");
  return { html, text };
}

export function contactInquiryEmail(opts: {
  reference: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  enquiryType: "personal" | "company";
  companyName: string;
  message: string;
}) {
  const senderType = opts.enquiryType === "company" ? "Company enquiry" : "Personal enquiry";
  const title = "A new website enquiry";
  const safeMessage = escapeEmailHtml(opts.message).replace(/\r?\n/g, "<br>");
  const html = corporateEmailShell(title, `${senderType} from ${opts.senderName}.`, `
    <p style="margin:0 0 18px;color:#5f574f;font-size:14px;line-height:1.65">A visitor sent a message through the Sunrise Motel contact page.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:13px">
      <tbody>
        ${corporateEmailRow("Reference", opts.reference)}
        ${corporateEmailRow("Enquiry type", senderType)}
        ${corporateEmailRow("Name", opts.senderName)}
        ${opts.companyName ? corporateEmailRow("Company", opts.companyName) : ""}
        ${corporateEmailRow("Email", opts.senderEmail)}
        ${corporateEmailRow("Phone", opts.senderPhone || "Not provided")}
      </tbody>
    </table>
    <h2 style="margin:22px 0 8px;font-size:15px">Message</h2>
    <div style="padding:14px 16px;border:1px solid #e8e1d8;border-radius:10px;background:#faf8f4;color:#403a34;font-size:14px;line-height:1.7;overflow-wrap:anywhere">${safeMessage}</div>
    <p style="margin:18px 0 0;color:#71685f;font-size:12px;line-height:1.6">Reply to this email to respond directly to the visitor.</p>
  `);
  const text = [
    `New website enquiry (${senderType})`,
    `Reference: ${opts.reference}`,
    `Name: ${opts.senderName}`,
    ...(opts.companyName ? [`Company: ${opts.companyName}`] : []),
    `Email: ${opts.senderEmail}`,
    `Phone: ${opts.senderPhone || "Not provided"}`,
    "",
    opts.message,
    "",
    "Reply to this email to respond directly to the visitor.",
  ].join("\n");
  return { html, text };
}

export function guestEmailHtml(opts: {
  guestName: string;
  roomType: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  reference: string;
  invoiceNumber: string;
  total: number;
  paid: number;
  trackUrl: string;
  extras: string[];
}) {
  const balance = Math.max(0, opts.total - opts.paid);
  const base = publicBaseUrl();
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 8px;color:#756c64;border-bottom:1px solid #f1ebe2">${k}</td><td style="padding:6px 8px;font-weight:bold;border-bottom:1px solid #f1ebe2">${v}</td></tr>`;
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#171513">
    <div style="background:#171513;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0">
      <div style="font-size:11px;letter-spacing:3px;color:#f28c18;font-weight:bold">SUNRISE MOTEL · AREA 5, LILONGWE</div>
      <h1 style="margin:6px 0 0;font-family:Georgia,serif;font-weight:400">Zikomo, ${opts.guestName} — your request is in.</h1>
      <p style="margin:8px 0 0;color:#e9d8c4;font-size:13px">We are holding <strong>${opts.roomType}</strong> while the front desk confirms. Keep reference <strong>${opts.reference}</strong>.</p>
    </div>
    <div style="border:1px solid #e9d8c4;border-top:0;padding:20px 24px;border-radius:0 0 10px 10px">
      <h2 style="font-size:14px;margin:0 0 10px">Your stay at a glance</h2>
      <table style="width:100%;font-size:13px;border-collapse:collapse">
        ${row("Booking reference", opts.reference)}
        ${row("Invoice", opts.invoiceNumber)}
        ${row("Room", opts.roomType)}
        ${row("Dates", `${opts.checkIn} to ${opts.checkOut} (${opts.nights} night${opts.nights > 1 ? "s" : ""})`)}
        ${row("Guests", `${opts.adults} adult${opts.adults > 1 ? "s" : ""}${opts.children ? ` + ${opts.children} child${opts.children > 1 ? "ren" : ""}` : ""}`)}
        ${opts.extras.length ? row("Extras", opts.extras.join(", ")) : ""}
        ${row("Total", `MWK ${opts.total.toLocaleString()}`)}
        ${row("Paid", `MWK ${opts.paid.toLocaleString()}`)}
        ${row("Balance due", `MWK ${balance.toLocaleString()}`)}
      </table>
      <p style="font-size:13px">Your <strong>pro-forma ${opts.invoiceNumber}</strong> is attached as a PDF. Pay by National Bank transfer (Acc 1009876543), Airtel Money <strong>+265 998 688 332</strong> or TNM Mpamba <strong>+265 888 123 456</strong>, then send proof on WhatsApp quoting <strong>${opts.reference}</strong>.</p>
      <p><a href="${base}${opts.trackUrl}" style="display:inline-block;background:#f28c18;color:#171513;font-weight:bold;text-decoration:none;padding:10px 18px;border-radius:6px">Track this booking</a></p>
      <p style="font-size:12px;color:#756c64">Front desk: +265 998 688 332 · Area 5, Lilongwe · <em>When you are here, you are family.</em></p>
    </div>
  </div>`;
}

// Sent when an admin creates a portal login (or resets one) and asks for the
// details to be emailed. Keeps the same dark/orange letterhead as guest mail so
// the team recognises it instantly and does not file it as spam.
export function staffCredentialsHtml(opts: {
  name: string;
  email: string;
  password: string;
  staffCode: string;
  role: "admin" | "staff";
  loginUrl?: string;
  portalUrl?: string;
  createdBy?: string | null;
  reset?: boolean;
}) {
  const base = (opts.portalUrl ?? publicBaseUrl()).replace(/\/$/, "");
  const loginUrl = opts.loginUrl ?? `${base}/admin`;
  const row = (k: string, v: string) =>
    `<tr><td style="padding:8px 10px;color:#756c64;border-bottom:1px solid #f1ebe2">${k}</td><td style="padding:8px 10px;font-weight:bold;border-bottom:1px solid #f1ebe2;font-family:'Courier New',monospace">${v}</td></tr>`;
  const roleLabel = opts.role === "admin" ? "Admin (full control)" : "Staff (bookings only)";
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#171513">
    <div style="background:#171513;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0">
      <div style="font-size:11px;letter-spacing:3px;color:#f28c18;font-weight:bold">SUNRISE MOTEL · MANAGER PORTAL</div>
      <h1 style="margin:6px 0 0;font-family:Georgia,serif;font-weight:400">Moni ${opts.name}, here is your ${opts.reset ? "new " : ""}login.</h1>
      <p style="margin:8px 0 0;color:#e9d8c4;font-size:13px">Use the details below to open the manager portal. Keep them private — anyone with them can see bookings and guest details.</p>
    </div>
    <div style="border:1px solid #e9d8c4;border-top:0;padding:20px 24px;border-radius:0 0 10px 10px">
      <h2 style="font-size:14px;margin:0 0 10px">Your account</h2>
      <table style="width:100%;font-size:13px;border-collapse:collapse">
        ${row("Email (login)", opts.email)}
        ${row("Password", opts.password)}
        ${row("Your staff ID", opts.staffCode)}
        ${row("Access level", roleLabel)}
      </table>
      <p style="font-size:13px"><a href="${loginUrl}" style="display:inline-block;background:#f28c18;color:#171513;font-weight:bold;text-decoration:none;padding:10px 18px;border-radius:6px;margin-top:14px">Open the manager portal</a></p>
      <p style="font-size:12px;color:#756c64">Sign in at <strong>${loginUrl}</strong> with the email and password above.${opts.createdBy ? ` This account was set up by ${opts.createdBy}.` : ""}</p>
      <p style="font-size:12px;color:#756c64">Every action you take in the portal is recorded against your staff ID (${opts.staffCode}), so please do not share this password. Ask an admin to reset it if you think someone else has seen it.</p>
      <p style="font-size:12px;color:#756c64">Front desk: +265 998 688 332 · Area 5, Lilongwe · <em>When you are here, you are family.</em></p>
    </div>
  </div>`;
}

export function adminAlertHtml(opts: {
  guestName: string;
  phone: string;
  email: string;
  roomType: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  reference: string;
  bookingNumber?: string | null;
  invoiceNumber: string;
  total: number;
  arrival: string | null;
  requests: string | null;
  extras: string[];
}) {
  const base = publicBaseUrl();
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#171513">
    <h2 style="margin:0 0 6px">New booking to review — ${opts.bookingNumber ?? opts.reference}</h2>
    <p style="margin:0 0 12px;color:#555"><strong>${opts.guestName}</strong> (${opts.phone}${opts.email ? ` · ${opts.email}` : ""}) requested <strong>${opts.roomType}</strong>, ${opts.checkIn} to ${opts.checkOut} (${opts.nights} night${opts.nights > 1 ? "s" : ""}), ${opts.adults} adult${opts.adults > 1 ? "s" : ""}${opts.children ? ` + ${opts.children} child${opts.children > 1 ? "ren" : ""}` : ""}.</p>
    <p style="font-size:13px">Invoice <strong>${opts.invoiceNumber}</strong> · Total <strong>MWK ${opts.total.toLocaleString()}</strong>${opts.extras.length ? ` · Extras: ${opts.extras.join(", ")}` : ""}${opts.arrival ? ` · Arrival: ${opts.arrival}` : ""}${opts.requests ? ` · Notes: ${opts.requests}` : ""}</p>
    <p style="font-size:13px">Open the <a href="${base}/admin">manager portal</a> to confirm, assign a room and email the guest.</p>
  </div>`;
}
