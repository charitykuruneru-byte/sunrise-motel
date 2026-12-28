import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { activationTokensTable, guestAccountsTable, guestsTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { issueActivationOtp } from "@/lib/guest-otp";
import { passwordResetRateLimited } from "@/lib/password-reset-rate-limit";

export const dynamic = "force-dynamic";

const RESET_REQUEST_ACTION = "guest.password_reset_requested";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUEST_MESSAGE =
  "If this email belongs to a guest account, reset instructions will be sent if email delivery is available. Check your spam folder. If no email arrives or you need an account invitation, contact the motel administrator.";

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { email?: string } | null;
    const email = (body?.email ?? "").trim().toLowerCase();
    if (email.length > 180 || !EMAIL_PATTERN.test(email)) {
      return json({ error: "Enter the email address on your guest account." }, 400);
    }

    const ip = clientIp(request);
    const [account] = await db
      .select()
      .from(guestAccountsTable)
      .where(eq(guestAccountsTable.loginEmail, email))
      .limit(1);
    const [guest] = account
      ? await db.select().from(guestsTable).where(eq(guestsTable.id, account.guestId)).limit(1)
      : [];
    const eligible = Boolean(account && guest && account.loginEmail && account.status !== "disabled");
    const throttled = await passwordResetRateLimited(RESET_REQUEST_ACTION, ip, email);

    await logAudit({
      action: RESET_REQUEST_ACTION,
      entity: "guest_account",
      entityId: eligible && account ? account.id : null,
      targetId: eligible && account ? account.id : null,
      targetEmail: email,
      summary: "A guest app password reset was requested.",
      actor: "system",
      actorLabel: email,
      ip,
      details: { eligible },
    });

    if (throttled.ipLimited) {
      return json({ error: "Too many reset requests. Please try again later." }, 429);
    }
    if (throttled.emailLimited || !account || !guest || !eligible) {
      return json({ success: true, message: REQUEST_MESSAGE });
    }

    const now = new Date();
    await db
      .update(activationTokensTable)
      .set({ consumedAt: now })
      .where(
        and(
          eq(activationTokensTable.accountId, account.id),
          eq(activationTokensTable.purpose, "password_reset"),
          isNull(activationTokensTable.consumedAt),
        ),
      );

    const issued = await issueActivationOtp({
      accountId: account.id,
      guestId: account.guestId,
      guestName: guest.fullName,
      email: account.loginEmail,
      phone: account.loginPhone ?? guest.phone,
      purpose: "password_reset",
      request,
    });

    if (!issued.emailSent) {
      await db
        .update(activationTokensTable)
        .set({ consumedAt: new Date() })
        .where(eq(activationTokensTable.id, issued.tokenId));
      await logAudit({
        action: "guest.password_reset_delivery_failed",
        entity: "guest_account",
        entityId: account.id,
        targetId: account.id,
        targetEmail: email,
        summary: "A guest password reset email could not be delivered.",
        actor: "system",
        actorLabel: email,
        ip,
        details: { reason: issued.emailReason },
      });
    } else {
      await logAudit({
        action: "guest.password_reset_link_sent",
        entity: "guest_account",
        entityId: account.id,
        targetId: account.id,
        targetEmail: email,
        summary: "A guest password reset link and verification code were emailed.",
        actor: "system",
        actorLabel: email,
        ip,
      });
    }

    return json({ success: true, message: REQUEST_MESSAGE });
  } catch (error) {
    console.error("Guest password recovery failed", error);
    return json({ error: "Password recovery could not be completed. Please try again or contact the motel administrator." }, 500);
  }
}
