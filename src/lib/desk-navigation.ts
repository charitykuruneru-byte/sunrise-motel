import {
  BedDouble,
  BellRing,
  ChefHat,
  CreditCard,
  MessageSquare,
  QrCode,
  Star,
  UtensilsCrossed,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type DeskTab = "today" | "rooms" | "access" | "orders" | "issues" | "tasks" | "menu" | "money" | "guests" | "reviews";

export const DESK_TABS: { id: DeskTab; label: string; icon: LucideIcon }[] = [
  { id: "today", label: "Today", icon: BellRing },
  { id: "rooms", label: "Room map", icon: BedDouble },
  { id: "access", label: "Room access", icon: QrCode },
  { id: "orders", label: "Orders", icon: UtensilsCrossed },
  { id: "issues", label: "Messages & issues", icon: MessageSquare },
  { id: "tasks", label: "Housekeeping", icon: Wrench },
  { id: "menu", label: "Menu availability", icon: ChefHat },
  { id: "money", label: "Payments & folios", icon: CreditCard },
  { id: "guests", label: "Guests", icon: Users },
  { id: "reviews", label: "Reviews & waitlist", icon: Star },
];

export const DESK_NAV_GROUPS: { label: string; tabs: DeskTab[] }[] = [
  { label: "Daily work", tabs: ["today", "rooms", "access", "tasks"] },
  { label: "Guest service", tabs: ["orders", "issues", "menu", "guests", "reviews"] },
  { label: "Payments", tabs: ["money"] },
];
