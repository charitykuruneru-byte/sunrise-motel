import type { Metadata } from "next";
import { AdminPasswordRecovery } from "@/components/admin/admin-password-recovery";
import { getAdministratorContactEmail } from "@/lib/admin-contact";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Reset password | Sunrise Manager",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const [{ token }, contactEmail] = await Promise.all([searchParams, getAdministratorContactEmail()]);
  return <AdminPasswordRecovery mode="reset" token={token ?? ""} contactEmail={contactEmail} />;
}
