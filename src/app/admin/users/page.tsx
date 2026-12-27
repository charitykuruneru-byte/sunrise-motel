import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import UserManagement from "@/components/admin/user-management";
import { AdminPageFrame } from "@/components/admin/admin-navigation";
import { isManagerRole, isSuperAdminRole, readSession } from "@/lib/staff-auth";

export const metadata: Metadata = { title: "Users | Sunrise Motel Admin", robots: { index: false, follow: false } };

type UsersPageProps = { searchParams: Promise<{ view?: string | string[] }> };

export default async function UsersPage({ searchParams }: UsersPageProps) {
  const request = new Request("https://sunrise.local/admin/users", { headers: await headers() });
  const user = await readSession(request);
  if (!user) redirect("/admin/login");
  if (!isManagerRole(user.role)) redirect("/admin");
  const params = await searchParams;
  const canManageUsers = isSuperAdminRole(user.role);
  const requestedView = Array.isArray(params.view) ? params.view[0] : params.view;
  const view = canManageUsers && requestedView === "invitations" ? "invitations" : "directory";
  return (
    <AdminPageFrame canViewUsers isAdmin={canManageUsers} managementSubsection={view} isMotelManager={["admin", "super_admin", "motel_manager"].includes(user.role)}>
      <UserManagement initialView={view} initialCanManage={canManageUsers} />
    </AdminPageFrame>
  );
}