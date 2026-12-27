import type { Metadata } from "next";
import { redirect } from "next/navigation";

// Live data: never prerendered — see src/lib/revalidate.ts
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Operations | Sunrise Motel",
  description: "Administrator operations for bookings, rooms, guest service and payments.",
  robots: { index: false, follow: false },
};

export default async function DeskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requestedTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const validTabs = ["today", "rooms", "access", "orders", "issues", "tasks", "menu", "money", "guests", "reviews"];
  const tabQuery = requestedTab && validTabs.includes(requestedTab)
    ? `&tab=${encodeURIComponent(requestedTab)}`
    : "";
  redirect(`/admin?section=operations${tabQuery}`);
}
