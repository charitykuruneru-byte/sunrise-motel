import type { Metadata } from "next";
import { AdminPasswordRecovery } from "@/components/admin/admin-password-recovery";
import { getAdministratorContactEmail } from "@/lib/admin-contact";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Password recovery | Sunrise Manager",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ForgotPasswordPage() {
  const contactEmail = await getAdministratorContactEmail();
  return <AdminPasswordRecovery mode="request" contactEmail={contactEmail} />;
}
