import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { hospitalityShiftsTable, staffTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { sendMail } from "@/lib/mail";
import { isSuperAdminRole, readSession } from "@/lib/staff-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!isSuperAdminRole(user.role)) return NextResponse.json({ error: "Administrator access is required to email reports." }, { status: 403 });

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 7_500_000) return NextResponse.json({ error: "The PDF is too large to email." }, { status: 413 });

  try {
    const body = await request.json() as Record<string, unknown>;
    const shiftId = typeof body.shiftId === "string" ? body.shiftId.trim() : "";
    const pdfBase64 = typeof body.pdfBase64 === "string" ? body.pdfBase64 : "";
    if (!/^[0-9a-f-]{36}$/i.test(shiftId)) return NextResponse.json({ error: "Choose a saved shift report." }, { status: 400 });
    if (pdfBase64.length > 7_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdfBase64)) {
      return NextResponse.json({ error: "The attached report file is invalid or too large." }, { status: 400 });
    }
    const pdf = Buffer.from(pdfBase64, "base64");
    if (pdf.length < 5 || pdf.length > 5_000_000 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return NextResponse.json({ error: "The attached report is not a valid PDF." }, { status: 400 });
    }

    const [shift] = await db.select().from(hospitalityShiftsTable)
      .where(eq(hospitalityShiftsTable.id, shiftId)).limit(1);
    if (!shift) return NextResponse.json({ error: "That saved shift could not be found." }, { status: 404 });

    const administrators = await db.select({ email: staffTable.email }).from(staffTable)
      .where(and(
        eq(staffTable.isActive, true),
        eq(staffTable.isDeleted, false),
        inArray(staffTable.role, ["admin", "super_admin"]),
      ))
      .then((rows) => rows.filter((row) => row.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)));
    const recipients = [...new Set(administrators.map((row) => row.email!))];
    if (recipients.length === 0) return NextResponse.json({ error: "No administrator accounts with a valid email address are registered." }, { status: 409 });

    const shiftLabel = shift.shiftCode === "morning" ? "Morning" : "Evening";
    const filename = `sunrise-balancing-${shift.businessDate}-${shift.shiftCode}.pdf`;
    const outcome = await sendMail({
      to: recipients,
      subject: `Sunrise Motel · ${shiftLabel} shift balancing · ${shift.businessDate}`,
      text: `The ${shiftLabel.toLowerCase()} shift balancing sheet for ${shift.businessDate} is attached.`,
      html: `<p>Dear Sunrise Motel administrator,</p><p>The ${shiftLabel.toLowerCase()} shift balancing sheet for <strong>${shift.businessDate}</strong> is attached.</p><p>This message was sent by ${user.name} from the administrator portal.</p>`,
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
    if (!outcome.sent) return NextResponse.json({ error: outcome.reason }, { status: 502 });

    await logAudit({
      action: "HOSPITALITY_SHIFT_REPORT_EMAILED",
      entity: "hospitality_shift",
      entityId: shift.id,
      summary: `${user.name} emailed the ${shift.shiftCode} balancing report to ${recipients.length} registered administrators.`,
      actor: "manager",
      actorLabel: `${user.staffCode} — ${user.name}`,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      ip: clientIp(request),
      metadata: { recipients: recipients.length, filename },
    });
    return NextResponse.json({ sent: true, recipientCount: recipients.length });
  } catch (error) {
    console.error("Email hospitality report failed", error);
    return NextResponse.json({ error: "Could not email the balancing report. Please try again." }, { status: 500 });
  }
}
