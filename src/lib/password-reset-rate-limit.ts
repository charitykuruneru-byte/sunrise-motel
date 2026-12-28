import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { auditLogTable } from "@/db/schema";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_IP = 10;
const MAX_REQUESTS_PER_EMAIL = 3;

export async function passwordResetRateLimited(action: string, ip: string | null, email: string) {
  const since = new Date(Date.now() - WINDOW_MS);
  const ipRequests = ip
    ? await db
        .select({ id: auditLogTable.id })
        .from(auditLogTable)
        .where(and(eq(auditLogTable.action, action), eq(auditLogTable.ip, ip), gt(auditLogTable.createdAt, since)))
        .limit(MAX_REQUESTS_PER_IP)
    : [];
  const emailRequests = await db
    .select({ id: auditLogTable.id })
    .from(auditLogTable)
    .where(and(eq(auditLogTable.action, action), eq(auditLogTable.targetEmail, email), gt(auditLogTable.createdAt, since)))
    .limit(MAX_REQUESTS_PER_EMAIL);

  return {
    ipLimited: ipRequests.length >= MAX_REQUESTS_PER_IP,
    emailLimited: emailRequests.length >= MAX_REQUESTS_PER_EMAIL,
  };
}
