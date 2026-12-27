export const AUDIT_FAMILIES = [
  { id: "all", label: "All activity" },
  { id: "Bookings", label: "Bookings" },
  { id: "Money", label: "Money & invoices" },
  { id: "Rooms", label: "Rooms" },
  { id: "Guests", label: "Guests" },
  { id: "People & access", label: "People & access" },
  { id: "Sign-ins", label: "Sign-ins" },
  { id: "Messages", label: "Messages" },
] as const;

export type AuditFamily = (typeof AUDIT_FAMILIES)[number]["id"];
