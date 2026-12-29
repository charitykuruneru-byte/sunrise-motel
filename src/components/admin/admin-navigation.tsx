"use client";

import { Fragment, ReactNode, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  BedDouble,
  Calendar,
  ChevronDown,
  CreditCard,
  Download,
  FileText,
  Flame,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  PanelsTopLeft,
  Send,
  Utensils,
  Users,
  type LucideIcon,
} from "lucide-react";
import { SunriseLogo } from "@/components/sunrise-logo";
import { AUDIT_FAMILIES } from "@/lib/audit-families";
import { DESK_TABS, type DeskTab } from "@/lib/desk-navigation";

export type AdminSection = "overview" | "sales" | "bookings" | "operations" | "invoices" | "quotes" | "gallery" | "posts" | "menu" | "rooms" | "reports" | "website";

type Counts = Partial<Record<"bookings" | "invoices" | "gallery" | "posts" | "menu" | "rooms" | "users", number>>;
type SubNavigationItem = { id: string; label: string; deskTab?: DeskTab; adminOnly?: boolean };
type SubNavigationGroup = { label: string; items: SubNavigationItem[] };
type ManagementItem = { href: string; label: string; icon: LucideIcon; countKey?: keyof Counts; managerOnly?: boolean; subsectionParam?: string; subsections?: SubNavigationGroup[] };
type SectionItem = { value: AdminSection; label: string; icon: LucideIcon; group: "operations" | "property"; countKey?: keyof Counts; managerOnly?: boolean; motelOnly?: boolean };
type NavigationGroup = "operations" | "property" | "management";

const sections: SectionItem[] = [
  { value: "overview", label: "Overview", icon: LayoutDashboard, group: "operations" },
  { value: "sales", label: "Sales & shifts", icon: CreditCard, group: "operations", managerOnly: true },
  { value: "bookings", label: "Bookings", icon: Calendar, group: "operations", countKey: "bookings" },
  { value: "operations", label: "Operations", icon: LayoutDashboard, group: "operations" },
  { value: "invoices", label: "Invoices", icon: FileText, group: "operations", countKey: "invoices" },
  { value: "quotes", label: "Corporate", icon: FileText, group: "operations", managerOnly: true },
  { value: "reports", label: "Reports", icon: Download, group: "operations", motelOnly: true },
  { value: "gallery", label: "Pictures", icon: ImageIcon, group: "property", countKey: "gallery" },
  { value: "posts", label: "Posts", icon: Flame, group: "property", countKey: "posts" },
  { value: "menu", label: "Menu", icon: Utensils, group: "property", countKey: "menu", managerOnly: true },
  { value: "rooms", label: "Rooms", icon: BedDouble, group: "property", countKey: "rooms", motelOnly: true },
  { value: "website", label: "Website content", icon: PanelsTopLeft, group: "property", motelOnly: true },
];

const management: ManagementItem[] = [
  {
    href: "/admin/audit-logs",
    label: "Audit trail",
    icon: History,
    subsections: [{
      label: "Record categories",
      items: [...AUDIT_FAMILIES],
    }],
  },
  {
    href: "/admin/users",
    label: "Users",
    icon: Users,
    countKey: "users",
    managerOnly: true,
    subsectionParam: "view",
    subsections: [
      { label: "Team", items: [{ id: "directory", label: "Staff directory" }] },
      { label: "Access", items: [{ id: "invitations", label: "Invitations", adminOnly: true }] },
    ],
  },
  {
    href: "/admin/notifications",
    label: "App push",
    icon: Send,
    subsectionParam: "view",
    subsections: [{
      label: "Messaging",
      items: [
        { id: "broadcast", label: "Compose broadcast" },
        { id: "delivery", label: "Delivery checks" },
        { id: "availability", label: "Availability alert" },
      ],
    }],
  },
  {
    href: "/admin/finance",
    label: "Finance",
    icon: CreditCard,
    managerOnly: true,
    subsectionParam: "view",
    subsections: [{
      label: "Financial records",
      items: [
        { id: "overview", label: "Daily overview" },
        { id: "night-audit", label: "Night audit" },
        { id: "expenses", label: "Expenses" },
      ],
    }],
  },
  {
    href: "/admin/calendar",
    label: "Calendar",
    icon: Calendar,
    managerOnly: true,
    subsectionParam: "view",
    subsections: [{
      label: "Room inventory",
      items: [
        { id: "availability", label: "Room availability" },
        { id: "unassigned", label: "Unassigned stays" },
        { id: "room-blocks", label: "Room blocks" },
      ],
    }],
  },
  {
    href: "/admin/housekeeping",
    label: "Housekeeping",
    icon: BedDouble,
    managerOnly: true,
    subsectionParam: "view",
    subsections: [{
      label: "Room operations",
      items: [
        { id: "room-board", label: "Room status board" },
        { id: "task-queue", label: "Open task queue" },
      ],
    }],
  },
];

const sectionSubNavigation: Partial<Record<AdminSection, SubNavigationGroup[]>> = {
  sales: [
    {
      label: "Hospitality sales",
      items: [
        { id: "overview", label: "Daily overview" },
        { id: "shift", label: "Shift register" },
        { id: "expenses", label: "Expenses & approvals" },
        { id: "unpaid", label: "Unpaid accounts" },
        { id: "family", label: "Family accounts" },
      ],
    },
    { label: "Reconciliation", items: [
      { id: "sheet", label: "Daily balance sheet" },
      { id: "closeout", label: "Shift closeout" },
      { id: "report", label: "Balancing report" },
      { id: "archive", label: "Report archive" },
    ] },
  ],
  operations: [
    { label: "Daily overview", items: [{ id: "desk:today", label: "Today", deskTab: "today" }] },
    {
      label: "Guest service",
      items: [
        { id: "desk:orders", label: "Orders", deskTab: "orders" },
        { id: "desk:issues", label: "Messages & issues", deskTab: "issues" },
        { id: "desk:reviews", label: "Reviews & waitlist", deskTab: "reviews" },
      ],
    },
  ],
  bookings: [
    {
      label: "Booking status",
      items: [
        { id: "all", label: "All bookings" },
        { id: "pending", label: "Pending" },
        { id: "awaiting_payment", label: "Awaiting payment" },
        { id: "confirmed", label: "Confirmed" },
        { id: "checked_in", label: "Checked in" },
        { id: "checked_out", label: "Checked out" },
        { id: "cancelled", label: "Cancelled" },
      ],
    },
    { label: "Guest service", items: [{ id: "desk:guests", label: "Guest directory", deskTab: "guests" }] },
  ],
  invoices: [
    {
      label: "Invoice status",
      items: [
        { id: "all", label: "All invoices" },
        { id: "proforma", label: "Awaiting payment" },
        { id: "paid", label: "Paid" },
        { id: "cancelled", label: "Cancelled" },
      ],
    },
    { label: "Payments", items: [{ id: "desk:money", label: "Payments & folios", deskTab: "money" }] },
  ],
  quotes: [
    {
      label: "Request status",
      items: [
        { id: "all", label: "All quote requests" },
        { id: "requested", label: "Needs review" },
        { id: "quoted", label: "Quoted" },
        { id: "accepted", label: "Accepted" },
        { id: "declined", label: "Declined" },
      ],
    },
    {
      label: "Invoice workflow",
      items: [
        { id: "invoice-needed", label: "Accepted · ready to invoice" },
        { id: "invoice-issued", label: "Invoices issued" },
      ],
    },
  ],
  reports: [
    { label: "Management", items: [{ id: "overview", label: "Weekly summary" }] },
    {
      label: "Finance",
      items: [
        { id: "bookings", label: "Sales & payments" },
        { id: "expenses", label: "Expenses" },
        { id: "customer-balances", label: "Customer balances" },
        { id: "mra-vat", label: "MRA / VAT" },
      ],
    },
    {
      label: "Operations",
      items: [
        { id: "user-activity", label: "User activity" },
        { id: "night-audit", label: "Night audit" },
      ],
    },
  ],
  gallery: [{
    label: "Picture category",
    items: [
      { id: "all", label: "All pictures" },
      { id: "Rooms", label: "Rooms" },
      { id: "Property", label: "Property" },
      { id: "Dining", label: "Dining" },
      { id: "Events", label: "Events" },
      { id: "Work", label: "Work" },
    ],
  }],
  posts: [
    {
      label: "Post type",
      items: [
        { id: "all", label: "All posts" },
        { id: "category:Event", label: "Events" },
        { id: "category:Special", label: "Specials" },
        { id: "category:Offer", label: "Offers" },
        { id: "category:News", label: "News" },
      ],
    },
    { label: "Publishing status", items: [{ id: "live", label: "Live" }, { id: "paused", label: "Paused" }] },
  ],
  menu: [{
    label: "Menu management",
    items: [
      { id: "items", label: "Menu items" },
      { id: "alerts", label: "Meal alerts", adminOnly: true },
      { id: "desk:menu", label: "Menu availability", deskTab: "menu" },
    ],
  }],
  rooms: [
    {
      label: "Room types",
      items: [
        { id: "all", label: "All room types" },
        { id: "active", label: "Visible room types" },
        { id: "hidden", label: "Hidden room types" },
      ],
    },
    {
      label: "Room operations",
      items: [
        { id: "desk:rooms", label: "Room map", deskTab: "rooms" },
        { id: "desk:access", label: "Room access", deskTab: "access" },
        { id: "desk:tasks", label: "Housekeeping", deskTab: "tasks" },
      ],
    },
  ],
};

export function isValidAdminSubsection(section: AdminSection, subsection: string, isAdmin = true) {
  return (sectionSubNavigation[section] ?? []).some((group) =>
    group.items.some((item) => item.id === subsection && (!item.adminOnly || isAdmin)),
  );
}

type AdminNavigationProps = {
  activeSection?: AdminSection;
  onSectionChange?: (section: AdminSection) => void;
  counts?: Counts;
  canViewUsers?: boolean;
  isRestaurantManager?: boolean;
  isMotelManager?: boolean;
  operationsTab?: DeskTab;
  onOperationsTabChange?: (tab: DeskTab) => void;
  activeSubsection?: string;
  onSubsectionChange?: (section: AdminSection, subsection: string) => void;
  isAdmin?: boolean;
  managementSubsection?: string;
};

export function AdminNavigation({
  activeSection,
  onSectionChange,
  counts = {},
  canViewUsers = true,
  isRestaurantManager = true,
  isMotelManager = true,
  operationsTab = "today",
  onOperationsTabChange,
  activeSubsection,
  onSubsectionChange,
  isAdmin = true,
  managementSubsection = "all",
}: AdminNavigationProps) {
  const pathname = usePathname();
  const router = useRouter();
  const visibleSections = sections.filter((section) =>
    (!("motelOnly" in section) || isMotelManager) &&
    (!("managerOnly" in section) || isMotelManager || isRestaurantManager),
  );
  const visibleManagement = management.filter((item) => !("managerOnly" in item) || canViewUsers);
  const currentManagement = visibleManagement.find((item) => item.href === pathname);
  const guestProfile = pathname.startsWith("/admin/guests/");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<NavigationGroup, boolean>>({
    operations: false,
    property: false,
    management: false,
  });
  const [expandedManagementItems, setExpandedManagementItems] = useState<Record<string, boolean>>({});
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const currentSection = visibleSections.find((section) => section.value === activeSection)
    ?? visibleSections.find((section) => guestProfile && section.value === "bookings")
    ?? visibleSections[0];
  const visibleSubNavigation = (section: AdminSection) => (sectionSubNavigation[section] ?? [])
    .map((group) => ({ ...group, items: group.items.filter((item) => !item.adminOnly || isAdmin) }))
    .filter((group) => group.items.length > 0);
  const visibleManagementSubsections = (item: ManagementItem) => (item.subsections ?? [])
    .map((group) => ({ ...group, items: group.items.filter((subitem) => !subitem.adminOnly || isAdmin) }))
    .filter((group) => group.items.length > 0);
  const sectionSubitem = currentSection
    ? visibleSubNavigation(currentSection.value).flatMap((group) => group.items).find((item) =>
      activeSubsection ? (item.deskTab ? `desk:${item.deskTab}` : item.id) === activeSubsection : item.id === "all" || item.id === "bookings" || item.id === "items" || item.id === "desk:today",
    )
    : undefined;
  const currentManagementSubitem = currentManagement
    ? visibleManagementSubsections(currentManagement).flatMap((group) => group.items)
      .find((item) => item.id === managementSubsection && (!item.adminOnly || isAdmin))
    : undefined;
  const currentDestinationLabel = currentManagementSubitem?.label
    ?? currentManagement?.label
    ?? sectionSubitem?.label
    ?? (currentSection?.value === "operations" ? DESK_TABS.find((tab) => tab.id === operationsTab)?.label : currentSection?.label)
    ?? "Navigate";

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMobileMenuOpen(false);
      mobileTriggerRef.current?.focus();
    };

    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenuOpen]);

  const goToSection = (section: AdminSection) => {
    setMobileMenuOpen(false);
    if (onSectionChange) onSectionChange(section);
    else router.push(`/admin?section=${section}`);
  };

  const goToSubsection = (section: AdminSection, item: SubNavigationItem) => {
    setMobileMenuOpen(false);
    if (item.deskTab) {
      if (onOperationsTabChange) onOperationsTabChange(item.deskTab);
      else router.push(`/admin?section=operations&tab=${item.deskTab}`);
      return;
    }
    if (onSubsectionChange) onSubsectionChange(section, item.id);
    else router.push(`/admin?section=${section}&sub=${encodeURIComponent(item.id)}`);
  };

  const renderGroupToggle = (group: NavigationGroup, label: string, controls: string, mobile = false) => (
    <button
      type="button"
      className={mobile ? "admin-mobile-nav-group-toggle" : "admin-side-section-label"}
      aria-expanded={!collapsedGroups[group]}
      aria-controls={controls}
      onClick={() => setCollapsedGroups((current) => ({ ...current, [group]: !current[group] }))}
    >
      <span>{label}</span>
      <ChevronDown
        size={mobile ? 16 : 13}
        className={collapsedGroups[group] ? "is-collapsed" : ""}
        aria-hidden="true"
      />
    </button>
  );

  const renderSectionSubNavigation = (section: AdminSection, mobile = false) => {
    const groups = visibleSubNavigation(section);
    if (groups.length === 0) return null;
    return (
      <div className={mobile ? "admin-mobile-nav-subgroups" : "admin-side-nav-subgroups"} aria-label={`${sections.find((item) => item.value === section)?.label ?? "Admin"} subsections`}>
        {groups.map((group) => (
        <div className={mobile ? "admin-mobile-nav-subgroup" : "admin-side-nav-subgroup"} key={group.label}>
          <span>{group.label}</span>
          {group.items.map((item) => {
            const itemKey = item.deskTab ? `desk:${item.deskTab}` : item.id;
            const active = activeSection === section && activeSubsection === itemKey;
            return (
              <button
                key={item.id}
                type="button"
                className={`${mobile ? "admin-mobile-nav-subitem" : "admin-side-nav-subitem"} ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => goToSubsection(section, item)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        ))}
      </div>
    );
  };

  const managementSubNavigationExpanded = (item: ManagementItem) =>
    expandedManagementItems[item.href] ?? currentManagement?.href === item.href;
  const managementSubNavigationId = (item: ManagementItem, mobile = false) =>
    `admin-${mobile ? "mobile-" : ""}management-${item.href.slice(1).replaceAll("/", "-")}-subnav`;

  const renderManagementSubNavigation = (item: ManagementItem, mobile = false) => {
    const groups = visibleManagementSubsections(item);
    if (groups.length === 0) return null;
    return (
    <div
      id={managementSubNavigationId(item, mobile)}
      className={mobile ? "admin-mobile-nav-subgroups" : "admin-side-nav-subgroups"}
      aria-label={`${item.label} categories`}
      hidden={!managementSubNavigationExpanded(item)}
    >
      {groups.map((group) => (
        <div className={mobile ? "admin-mobile-nav-subgroup" : "admin-side-nav-subgroup"} key={group.label}>
          <span>{group.label}</span>
          {group.items.map((subitem) => {
            const active = currentManagement?.href === item.href && managementSubsection === subitem.id;
            return (
              <Link
                key={subitem.id}
                href={`${item.href}?${item.subsectionParam ?? "family"}=${encodeURIComponent(subitem.id)}`}
                className={`${mobile ? "admin-mobile-nav-subitem" : "admin-side-nav-subitem"} ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileMenuOpen(false)}
              >
                {subitem.label}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
    );
  };

  const renderManagementItem = (item: ManagementItem, mobile = false) => {
    const Icon = item.icon;
    const active = currentManagement?.href === item.href;
    const count = item.countKey ? counts[item.countKey] : undefined;
    const hasSubsections = visibleManagementSubsections(item).length > 0;
    const expanded = managementSubNavigationExpanded(item);
    return (
      <Fragment key={item.href}>
        <div className={mobile ? "admin-mobile-management-nav-row" : "admin-side-management-nav-row"}>
          <Link
            href={item.href}
            className={`${mobile ? "admin-mobile-management-nav-link" : "admin-side-management-nav-link"} ${active ? "active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={mobile ? () => setMobileMenuOpen(false) : undefined}
          >
            <Icon size={15} aria-hidden="true" />
            {item.label}
            {count !== undefined && <em>{count}</em>}
          </Link>
          {hasSubsections ? (
            <button
              type="button"
              className={mobile ? "admin-mobile-management-nav-toggle" : "admin-side-management-nav-toggle"}
              aria-label={`${expanded ? "Collapse" : "Expand"} ${item.label} subnavigation`}
              aria-expanded={expanded}
              aria-controls={managementSubNavigationId(item, mobile)}
              onClick={() => setExpandedManagementItems((current) => ({ ...current, [item.href]: !expanded }))}
            >
              <ChevronDown size={mobile ? 16 : 14} className={expanded ? "" : "is-collapsed"} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {renderManagementSubNavigation(item, mobile)}
      </Fragment>
    );
  };

  return (
    <>
      <aside
        className="admin-side-nav"
        aria-label="Admin navigation"
      >
        <div className="admin-side-nav-head">
          <span className="admin-side-title">Navigation</span>
          <small>Admin</small>
        </div>

        <div className="admin-side-nav-section">
          {renderGroupToggle("operations", "Operations", "admin-side-nav-operations")}
          <div id="admin-side-nav-operations" className="admin-side-nav-section-content" hidden={collapsedGroups.operations}>
            {visibleSections.filter((section) => section.group === "operations").map((section) => {
              const Icon = section.icon;
              const count = section.countKey ? counts[section.countKey] : undefined;
              const active = activeSection === section.value || (guestProfile && section.value === "bookings");
              return (
                <Fragment key={section.value}>
                  {onSectionChange ? (
                    <button type="button" className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={() => goToSection(section.value)}>
                      <Icon size={15} /> {section.label} {count !== undefined && <em>{count}</em>}
                    </button>
                  ) : (
                    <Link href={`/admin?section=${section.value}`} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
                      <Icon size={15} /> {section.label} {count !== undefined && <em>{count}</em>}
                    </Link>
                  )}
                  {active && renderSectionSubNavigation(section.value)}
                </Fragment>
              );
            })}
          </div>
        </div>

        <div className="admin-side-nav-section">
          {renderGroupToggle("property", "Property", "admin-side-nav-property")}
          <div id="admin-side-nav-property" className="admin-side-nav-section-content" hidden={collapsedGroups.property}>
            {visibleSections.filter((section) => section.group === "property").map((section) => {
              const Icon = section.icon;
              const count = section.countKey ? counts[section.countKey] : undefined;
              const active = onSectionChange ? activeSection === section.value : guestProfile && section.value === "bookings";
              return (
                <Fragment key={section.value}>
                  {onSectionChange ? (
                    <button type="button" className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={() => goToSection(section.value)}>
                      <Icon size={15} /> {section.label} {count !== undefined && <em>{count}</em>}
                    </button>
                  ) : (
                    <Link href={`/admin?section=${section.value}`} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
                      <Icon size={15} /> {section.label} {count !== undefined && <em>{count}</em>}
                    </Link>
                  )}
                  {active && renderSectionSubNavigation(section.value)}
                </Fragment>
              );
            })}
          </div>
        </div>

        <div className="admin-side-nav-section">
          {renderGroupToggle("management", "Management", "admin-side-nav-management")}
          <div id="admin-side-nav-management" className="admin-side-nav-section-content" hidden={collapsedGroups.management}>
            {visibleManagement.map((item) => renderManagementItem(item))}
          </div>
        </div>
      </aside>

      <nav className="admin-mobile-nav" aria-label="Admin navigation">
        <button
          ref={mobileTriggerRef}
          className="admin-mobile-nav-trigger"
          type="button"
          aria-expanded={mobileMenuOpen}
          aria-controls="admin-mobile-destination"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          <span>Navigate</span>
          <strong>{currentDestinationLabel}</strong>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
        <div className="admin-mobile-nav-menu" id="admin-mobile-destination" hidden={!mobileMenuOpen}>
          <div className="admin-mobile-nav-group">
            {renderGroupToggle("operations", "Operations", "admin-mobile-nav-operations", true)}
            <div id="admin-mobile-nav-operations" className="admin-mobile-nav-group-content" hidden={collapsedGroups.operations}>
              {visibleSections.filter((section) => section.group === "operations").map((section) => (
                <Fragment key={section.value}>
                  <button
                    type="button"
                    className={currentSection?.value === section.value ? "active" : ""}
                    aria-current={currentSection?.value === section.value ? "page" : undefined}
                    onClick={() => goToSection(section.value)}
                  >
                    {section.label}
                    {section.countKey && counts[section.countKey] !== undefined && <em>{counts[section.countKey]}</em>}
                  </button>
                  {currentSection?.value === section.value && renderSectionSubNavigation(section.value, true)}
                </Fragment>
              ))}
            </div>
          </div>
          <div className="admin-mobile-nav-group">
            {renderGroupToggle("property", "Property", "admin-mobile-nav-property", true)}
            <div id="admin-mobile-nav-property" className="admin-mobile-nav-group-content" hidden={collapsedGroups.property}>
              {visibleSections.filter((section) => section.group === "property").map((section) => (
                <Fragment key={section.value}>
                  <button
                    type="button"
                    className={currentSection?.value === section.value ? "active" : ""}
                    aria-current={currentSection?.value === section.value ? "page" : undefined}
                    onClick={() => goToSection(section.value)}
                  >
                    {section.label}
                    {section.countKey && counts[section.countKey] !== undefined && <em>{counts[section.countKey]}</em>}
                  </button>
                  {currentSection?.value === section.value && renderSectionSubNavigation(section.value, true)}
                </Fragment>
              ))}
            </div>
          </div>
          <div className="admin-mobile-nav-group">
            {renderGroupToggle("management", "Management", "admin-mobile-nav-management", true)}
            <div id="admin-mobile-nav-management" className="admin-mobile-nav-group-content" hidden={collapsedGroups.management}>
              {visibleManagement.map((item) => renderManagementItem(item, true))}
            </div>
          </div>
        </div>
      </nav>
    </>
  );
}

type AdminPageFrameProps = AdminNavigationProps & { children: ReactNode };

export function AdminPageFrame({ children, ...navigationProps }: AdminPageFrameProps) {
  return (
    <>
      <style jsx global>{`
        .admin-frame-header {
          position: sticky;
          top: 0;
          z-index: 50;
        }
        .admin-page-frame .admin-side-nav {
          position: fixed;
          top: 77px;
          height: calc(100vh - 77px);
          height: calc(100dvh - 77px);
          z-index: 40;
        }
        .admin-page-frame .admin-mobile-nav {
          position: sticky;
          top: 77px;
          z-index: 45;
        }
        .admin-page-frame-content .sunrise-app-root > main,
        .admin-page-frame-content > main.admin-page {
          box-sizing: border-box;
          width: 100%;
          max-width: 1320px !important;
          margin-inline: auto !important;
          padding: 28px clamp(16px, 2.4vw, 34px) 64px !important;
        }
        .admin-page-frame-content .hero-headline,
        .admin-page-frame-content .admin-page-header h1 {
          color: var(--ink);
          font-family: var(--serif);
          font-size: clamp(34px, 3.5vw, 48px);
          font-weight: 600;
          letter-spacing: -0.035em;
          line-height: 1.08;
        }
        .admin-page-frame-content .hero-description,
        .admin-page-frame-content .admin-page-header > div > p:last-child {
          max-width: 760px;
          color: var(--muted) !important;
          font-size: 14px;
          line-height: 1.7;
        }
        .admin-page-frame-content .form-fields-group {
          border: 1px solid rgba(23, 21, 19, 0.09);
          border-radius: 18px;
          background: rgba(255, 255, 255, 0.82);
          box-shadow: 0 8px 30px rgba(23, 21, 19, 0.035);
        }
        .admin-page-frame-content .manager-kpi-card,
        .admin-page-frame-content .manager-board-column {
          border-color: rgba(23, 21, 19, 0.09) !important;
          border-radius: 18px !important;
          background: rgba(255, 255, 255, 0.82) !important;
          box-shadow: 0 8px 30px rgba(23, 21, 19, 0.035);
        }
        .admin-page-frame-content .manager-board-room {
          border-color: rgba(23, 21, 19, 0.08) !important;
          border-radius: 14px !important;
          box-shadow: 0 4px 14px rgba(23, 21, 19, 0.025);
        }
        .admin-page-frame-content .section-toolbar {
          gap: 16px;
          align-items: center;
        }
        .admin-page-frame-content .section-toolbar h2,
        .admin-page-frame-content .user-section-heading h2 {
          color: var(--ink);
          font-family: var(--serif);
          letter-spacing: -0.02em;
        }
        .admin-page-frame-content .invoice-row,
        .admin-page-frame-content .user-section {
          border-color: rgba(23, 21, 19, 0.09);
          border-radius: 16px;
          background: rgba(255, 255, 255, 0.84);
        }
        .admin-page-frame-content .invoice-issue-date {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          color: var(--muted);
          font-size: 11px;
        }
        .admin-page-frame-content .invoice-issue-date input {
          min-height: 34px;
          padding: 5px 8px;
          border: 1px solid rgba(23, 21, 19, 0.14);
          border-radius: 8px;
          background: white;
          color: var(--ink);
          font: inherit;
        }
        .admin-page-frame-content .invoice-issue-date .btn-action {
          min-height: 32px;
        }
        .admin-page-frame-content .calendar-grid-scroll {
          border: 1px solid rgba(23, 21, 19, 0.1);
          border-radius: 16px;
          background: rgba(255, 255, 255, 0.9);
          box-shadow: 0 8px 30px rgba(23, 21, 19, 0.035);
        }
        .admin-page-frame-content .admin-btn,
        .admin-page-frame-content .btn-action {
          transition: transform 160ms ease, box-shadow 160ms ease, background-color 160ms ease, border-color 160ms ease;
        }
        .admin-page-frame-content .admin-btn:not(:disabled):hover,
        .admin-page-frame-content .btn-action:not(:disabled):hover {
          transform: translateY(-1px);
          box-shadow: 0 5px 14px rgba(23, 21, 19, 0.09);
        }
        @media (max-width: 760px) {
          .admin-page-frame-content .sunrise-app-root > main,
          .admin-page-frame-content > main.admin-page {
            padding: 22px 14px 48px !important;
          }
          .admin-page-frame-content .hero-headline,
          .admin-page-frame-content .admin-page-header h1 {
            font-size: clamp(30px, 8vw, 40px);
          }
          .admin-page-frame-content .section-toolbar {
            align-items: flex-start;
            flex-wrap: wrap;
          }
        }
      `}</style>
      <header className="admin-header admin-frame-header">
        <div className="admin-header-left">
          <Link href="/" className="back-link"><ArrowLeft size={15} /> Site</Link>
          <div className="admin-brand">
            <SunriseLogo size="small" animated={false} theme="dark" showTagline={false} />
            <div className="admin-title">
              <span className="admin-badge">MANAGER PORTAL</span>
              <small>Property operations · finance · accountability</small>
            </div>
          </div>
        </div>
        <div className="admin-header-actions">
          <Link className="admin-btn" href="/admin?section=operations"><LayoutDashboard size={15} /> Operations</Link>
        </div>
      </header>
      <div className="admin-page-frame">
        <AdminNavigation {...navigationProps} />
        <div className="admin-page-frame-content">{children}</div>
      </div>
    </>
  );
}