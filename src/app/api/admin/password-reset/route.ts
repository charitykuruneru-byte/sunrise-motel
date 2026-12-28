import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { staffPasswordResetTokensTable, staffTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { isManagerRole } from "@/lib/staff-auth";
import { hashPassword } from "@/lib/password";
import { publicBaseUrl } from "@/lib/mail";
import { notifyByEmail } from "@/lib/notify";
import { passwordResetRateLimited } from "@/lib/password-reset-rate-limit";

export const dynamic = "force-dynamic";

const RESET_REQUEST_ACTION = "staff.password_reset_requested";
const RESET_TTL_MINUTES = 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUEST_MESSAGE =
  "If this email belongs to an active manager account, reset instructions will be sent if email delivery is available. Check your spam folder. If no email arrives or you need portal access, contact an administrator.";

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function requestReset(request: Request, email: string) {
  const ip = clientIp(request);
  const [staff] = await db.select().from(staffTable).where(eq(staffTable.email, email)).limit(1);
  const eligible = Boolean(staff && staff.isActive && !staff.isDeleted && isManagerRole(staff.role));
  const throttled = await passwordResetRateLimited(RESET_REQUEST_ACTION, ip, email);

  await logAudit({
    action: RESET_REQUEST_ACTION,
    entity: "auth",
    targetId: eligible && staff ? staff.id : null,
    targetEmail: email,
    summary: "A manager portal password reset was requested.",
    actor: "system",
    ip,
    details: { eligible },
  });

  if (throttled.ipLimited) {
    return json({ error: "Too many reset requests. Please try again later." }, 429);
  }
  if (throttled.emailLimited || !staff || !staff.isActive || staff.isDeleted || !isManagerRole(staff.role)) {
    return json({ success: true, message: REQUEST_MESSAGE });
  }

  const token = randomBytes(32).toString("base64url");
  const hashedToken = tokenHash(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RESET_TTL_MINUTES * 60_000);

  await db.delete(staffPasswordResetTokensTable).where(eq(staffPasswordResetTokensTable.staffId, staff.id));
  await db.insert(staffPasswordResetTokensTable).values({
    id: randomUUID(),
    staffId: staff.id,
    tokenHash: hashedToken,
    expiresAt,
    requestIp: ip?.slice(0, 64) ?? null,
  });

  const resetUrl = `${publicBaseUrl(request)}/admin/reset-password?token=${encodeURIComponent(token)}`;
  const delivery = await notifyByEmail({
    to: staff.email,
    subject: "Reset your Sunrise Motel manager portal password",
    html:
      `<p>A password reset was requested for your Sunrise Motel manager portal account.</p>` +
      `<p><a href="${resetUrl}">Reset your password</a>. This link expires in ${RESET_TTL_MINUTES} minutes and can only be used once.</p>` +
      "<p>If you did not request this, you can ignore this email. Your password will not change.</p>",
    text:
      `A password reset was requested for your Sunrise Motel manager portal account. ` +
      `Reset your password: ${resetUrl} (expires in ${RESET_TTL_MINUTES} minutes and can only be used once). ` +
      "If you did not request this, ignore this email.",
    template: "staff_password_reset",
    logBody: "Password reset instructions sent; one-time token omitted from notification log.",
  });

  if (!delivery.sent) {
    await db
      .update(staffPasswordResetTokensTable)
      .set({ consumedAt: new Date() })
      .where(eq(staffPasswordResetTokensTable.tokenHash, hashedToken));
    await logAudit({
      action: "staff.password_reset_delivery_failed",
      entity: "auth",
      entityId: staff.id,
      targetId: staff.id,
      targetEmail: staff.email,
      summary: "A manager password reset email could not be delivered.",
      actor: "system",
      ip,
      details: { reason: delivery.reason },
    });
  }

  return json({ success: true, message: REQUEST_MESSAGE });
}

async function completeReset(request: Request, body: { token?: string; password?: string; confirmPassword?: string }) {
  const token = body.token ?? "";
  const password = body.password ?? "";
  if (!token) return json({ error: "This reset link is invalid or expired. Request a new link." }, 410);
  if (password.length < 8) return json({ error: "Choose a password with at least 8 characters." }, 400);
  if (body.confirmPassword !== password) return json({ error: "The two passwords do not match." }, 400);

  const { salt, hash } = await hashPassword(password);
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [reset] = await tx
      .update(staffPasswordResetTokensTable)
      .set({ consumedAt: now })
      .where(
        and(
          eq(staffPasswordResetTokensTable.tokenHash, tokenHash(token)),
          isNull(staffPasswordResetTokensTable.consumedAt),
          gt(staffPasswordResetTokensTable.expiresAt, now),
        ),
      )
      .returning({ staffId: staffPasswordResetTokensTable.staffId });
    if (!reset) return null;

    const [staff] = await tx
      .select()
      .from(staffTable)
      .where(eq(staffTable.id, reset.staffId))
      .limit(1);
    if (!staff || !staff.isActive || staff.isDeleted || !isManagerRole(staff.role)) return null;

    await tx
      .update(staffTable)
      .set({
        passwordHash: hash,
        passwordSalt: salt,
        sessionVersion: staff.sessionVersion + 1,
      })
      .where(eq(staffTable.id, staff.id));
    return staff;
  });

  if (!updated) return json({ error: "This reset link is invalid or expired. Request a new link." }, 410);

  await logAudit({
    action: "staff.password_reset_completed",
    entity: "auth",
    entityId: updated.id,
    targetId: updated.id,
    targetEmail: updated.email,
    summary: `${updated.name} reset their manager portal password; existing sessions were revoked.`,
    actor: "system",
    ip: clientIp(request),
    actorRole: updated.role,
  });
  return json({ success: true });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as
      | { action?: string; email?: string; token?: string; password?: string; confirmPassword?: string }
      | null;
    if (!body) return json({ error: "Enter the requested information and try again." }, 400);

    if (body.action === "request") {
      const email = (body.email ?? "").trim().toLowerCase();
      if (email.length > 180 || !EMAIL_PATTERN.test(email)) {
        return json({ error: "Enter a valid staff email address." }, 400);
      }
      return await requestReset(request, email);
    }

    if (body.action === "complete") return await completeReset(request, body);
    return json({ error: "Choose a valid password recovery action." }, 400);
  } catch (error) {
    console.error("Manager password recovery failed", error);
    return json({ error: "Password recovery could not be completed. Please try again or contact an administrator." }, 500);
  }
}
