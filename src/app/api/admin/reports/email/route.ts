import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { staffTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { sendMail } from "@/lib/mail";
import { isSuperAdminRole, readSession } from "@/lib/staff-auth";
import { malawiDatePart } from "@/lib/time";

export const dynamic = "force-dynamic";

const reportLabels = {
  overview: "Weekly management summary",
  bookings: "Sales and payments",
  expenses: "Expense ledger",
  "customer-balances": "Customer balances",
  "mra-vat": "MRA / VAT working paper",
  "night-audit": "Night audit",
  "user-activity": "User activity",
} as const;

type ReportType = keyof typeof reportLabels;

function validDate(value: string) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00+02:00`);
  return !Number.isNaN(parsed.getTime()) && malawiDatePart(parsed) === value;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function POST(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isSuperAdminRole(user.role)) {
    return NextResponse.json({ error: "Administrator access is required to email reports." }, { status: 403 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 7_500_000) {
    return NextResponse.json({ error: "The report PDF is too large to email." }, { status: 413 });
  }

  try {
    const body = await request.json() as Record<string, unknown>;
    const report = typeof body.report === "string" && Object.hasOwn(reportLabels, body.report)
      ? body.report as ReportType
      : null;
    const from = typeof body.from === "string" ? body.from : "";
    const to = typeof body.to === "string" ? body.to : "";
    const pdfBase64 = typeof body.pdfBase64 === "string" ? body.pdfBase64 : "";
    if (!report) return NextResponse.json({ error: "Choose a supported report." }, { status: 400 });
    if (!validDate(from) || !validDate(to) || (from && to && from > to)) {
      return NextResponse.json({ error: "Choose a valid report date range." }, { status: 400 });
    }
    if (pdfBase64.length > 7_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdfBase64)) {
      return NextResponse.json({ error: "The attached report file is invalid or too large." }, { status: 400 });
    }

    const pdf = Buffer.from(pdfBase64, "base64");
    if (pdf.length < 5 || pdf.length > 5_000_000 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return NextResponse.json({ error: "The attached report is not a valid PDF." }, { status: 400 });
    }

    const administrators = await db.select({ email: staffTable.email }).from(staffTable)
      .where(and(
        eq(staffTable.isActive, true),
        eq(staffTable.isDeleted, false),
        inArray(staffTable.role, ["admin", "super_admin"]),
      ))
      .then((rows) => rows.filter((row) => row.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)));
    const recipients = [...new Set(administrators.map((row) => row.email!))];
    if (recipients.length === 0) {
      return NextResponse.json({ error: "No administrator accounts with a valid email address are registered." }, { status: 409 });
    }

    const period = from || to ? `${from || "Any date"} to ${to || "Any date"}` : "All dates";
    const filename = `sunrise-${report}-${from || "all"}-${to || "all"}.pdf`;
    const label = reportLabels[report];
    const outcome = await sendMail({
      to: recipients,
      subject: `Sunrise Motel · ${label} · ${period}`,
      text: `${label}\nPeriod: ${period}\n\nThe branded report PDF is attached. Sent by ${user.name} from the administrator portal.`,
      html: `<div style="font-family:Arial,sans-serif;color:#24241f;max-width:680px;margin:0 auto"><div style="border-bottom:3px solid #e88624;padding:18px 0"><p style="margin:0;color:#6f756d;font-size:11px;font-weight:bold;letter-spacing:2px">SUNRISE MOTEL · MANAGEMENT REPORT</p><h1 style="margin:8px 0 0;font-size:23px">${escapeHtml(label)}</h1></div><p style="margin:20px 0 6px"><strong>Reporting period</strong></p><p style="margin:0 0 16px">${escapeHtml(period)}</p><p>The branded report PDF is attached for review and filing.</p><p style="color:#6f756d;font-size:12px">Sent by ${escapeHtml(user.name)} from the administrator portal.</p></div>`,
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
    if (!outcome.sent) return NextResponse.json({ error: outcome.reason }, { status: 502 });

    await logAudit({
      action: "MANAGEMENT_REPORT_EMAILED",
      entity: "management_report",
      entityId: null,
      summary: `${user.name} emailed the ${report} report to ${recipients.length} registered administrators.`,
      actor: "manager",
      actorLabel: `${user.staffCode} — ${user.name}`,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      ip: clientIp(request),
      metadata: { report, from: from || null, to: to || null, recipients: recipients.length, filename },
    });

    return NextResponse.json({ sent: true, recipientCount: recipients.length });
  } catch (error) {
    console.error("Email management report failed", error);
    return NextResponse.json({ error: "Could not email this report. Please try again." }, { status: 500 });
  }
}
