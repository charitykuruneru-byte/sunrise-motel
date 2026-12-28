import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { staffTable } from "@/db/schema";
import { DEFAULT_ADMIN_INVITES } from "@/lib/staff-invite";
import { setting } from "@/lib/settings";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function getAdministratorContactEmail() {
  const configured = await setting("ADMIN_EMAIL");
  if (EMAIL_PATTERN.test(configured)) return configured;

  const [admin] = await db
    .select({ email: staffTable.email })
    .from(staffTable)
    .where(
      and(
        inArray(staffTable.role, ["super_admin", "admin"]),
        eq(staffTable.isActive, true),
        eq(staffTable.isDeleted, false),
      ),
    )
    .limit(1);
  if (admin?.email) return admin.email;

  return DEFAULT_ADMIN_INVITES[0]?.email ?? "";
}
