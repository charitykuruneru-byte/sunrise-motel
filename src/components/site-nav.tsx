"use client";

import {
  BedDouble,
  BriefcaseBusiness,
  CalendarCheck,
  Home,
  Layers,
  MapPin,
  Menu,
  MessageCircle,
  Phone,
  Search,
  ShieldCheck,
  Smartphone,
  Utensils,
  Waves,
  Wifi,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SunriseLogo } from "@/components/sunrise-logo";
import { MealAlertBell } from "@/components/meal-notifications";

/**
 * Public navigation separates the motel's main destinations from booking,
 * guest-service, staff, and contact links so guests can scan the menu quickly.
 *
 * The desktop header prioritizes destinations and availability; the responsive
 * menu groups the remaining actions without hiding the manager portal or contact
 * options. Internal keys keep existing page-level active props stable.
 */

export const WHATSAPP_NUMBER = "265998688332";
export const whatsappLink = (message: string) => `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
export const WHATSAPP_DEFAULT = whatsappLink("Hello Sunrise Motel, I would like to make an enquiry.");

type NavItem = { key: string; label: string; href: string; sub?: string; icon: typeof Home };

const PRIMARY: NavItem[] = [
  { key: "Home", label: "Home", href: "/", icon: Home },
  { key: "Stay", label: "Rooms", href: "/stay", sub: "Accommodation & availability", icon: BedDouble },
  { key: "Dine", label: "Dining", href: "/menu", sub: "Restaurant menu", icon: Utensils },
  { key: "Unwind", label: "Events", href: "/unwind", sub: "Braai, live events & lounge", icon: Waves },
  { key: "Connect", label: "Guest Wi-Fi", href: "/connect", sub: "Internet & workspace", icon: Wifi },
  { key: "Gallery", label: "Gallery", href: "/gallery", icon: Layers },
];

export default function SiteNav({
  active,
  bookingHref = "/#rooms-section",
  showStickyBar = true,
}: {
  /** Which primary item is the current page, e.g. "Stay". */
  active?: string;
  /** Where "Check availability" points — the search on this page when there is one. */
  bookingHref?: string;
  showStickyBar?: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const resolvedActive = (() => {
    if (active) return active;
    if (!pathname || pathname === "/") return "Home";
    const clean = pathname.split("/")[1];
    const match = PRIMARY.find((item) => {
      const route = item.href.split("/")[1] ?? "";
      return route && route === clean;
    });
    return match?.key ?? null;
  })();

  const isUtilityActive = (href: string) => pathname === href || Boolean(pathname?.startsWith(`${href}/`));
  const closeMenu = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  return (
    <div className="site-nav-root">
      {/* ---------------- TIER 1 — utility bar ---------------- */}
      <div className="mobile-top-utility">
        <div className="utility-container">
          <a href="tel:+265998688332" className="utility-link">
            <Phone size={12} className="accent-orange" /> +265 998 688 332
          </a>
          <span className="utility-item utility-location">
            <MapPin size={12} className="accent-orange" /> Area 5, Lilongwe
          </span>
          <div className="utility-right">
            <a href="/app" className="utility-link">
              <Smartphone size={12} className="accent-orange" /> Download the app
            </a>
          </div>
        </div>
      </div>

      {/* ---------------- TIER 2 — primary navigation + action cluster ---------------- */}
      <header className="mobile-main-header">
        <div className="header-inner site-header-inner">
          {/* The logo always links home — but the Home *label* still exists in the
              primary row, so the logo is never the only way back (Part 2.6). */}
          <Link href="/" className="header-logo-link" aria-label="Sunrise Motel home">
            <SunriseLogo size="small" animated theme="dark" />
          </Link>

          <nav id="site-primary-navigation" className={`header-nav-menu site-primary-nav ${open ? "is-visible" : ""}`} aria-label="Main navigation">
            <div className="nav-primary-links" role="group" aria-label="Explore Sunrise Motel">
              <p className="nav-drawer-section-label">Explore</p>
              {PRIMARY.map((item) => {
                const Icon = item.icon;
                const isActive = resolvedActive === item.key;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`site-nav-item ${isActive ? "is-active" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    onClick={closeMenu}
                  >
                    <span className="nav-item-main">
                      <Icon size={16} /> {item.label}
                    </span>
                    {item.sub && <small className="nav-item-sub">{item.sub}</small>}
                  </Link>
                );
              })}
            </div>

            <div className="nav-utility-section" role="group" aria-label="Booking and guest services">
              <p className="nav-drawer-section-label">Bookings &amp; guest services</p>
              <Link href="/track" className={`nav-utility-link ${isUtilityActive("/track") ? "is-active" : ""}`} aria-current={isUtilityActive("/track") ? "page" : undefined} onClick={closeMenu}>
                <Search size={15} /> Track a booking
              </Link>
              <Link href="/quote" className={`nav-utility-link ${isUtilityActive("/quote") ? "is-active" : ""}`} aria-current={isUtilityActive("/quote") ? "page" : undefined} onClick={closeMenu}>
                <BriefcaseBusiness size={15} /> Group bookings &amp; quotes
              </Link>
              <Link href="/app" className={`nav-utility-link ${isUtilityActive("/app") ? "is-active" : ""}`} aria-current={isUtilityActive("/app") ? "page" : undefined} onClick={closeMenu}>
                <Smartphone size={15} /> Download the app
              </Link>
              <Link href="/room" className={`nav-utility-link ${isUtilityActive("/room") ? "is-active" : ""}`} aria-current={isUtilityActive("/room") ? "page" : undefined} onClick={closeMenu}>
                <BriefcaseBusiness size={15} /> Room service &amp; guest support
              </Link>
            </div>

            <div className="nav-staff-section" role="group" aria-label="Staff access">
              <p className="nav-drawer-section-label">Staff</p>
              <Link href="/admin" className={`nav-utility-link admin-nav-link ${isUtilityActive("/admin") ? "is-active" : ""}`} aria-current={isUtilityActive("/admin") ? "page" : undefined} onClick={closeMenu}>
                <ShieldCheck size={15} /> Manager portal
              </Link>
            </div>

            <div className="nav-drawer-contact" role="group" aria-label="Contact Sunrise Motel">
              <p className="nav-drawer-section-label">Contact</p>
              <a href="tel:+265998688332">
                <Phone size={15} /> Call the front desk
              </a>
              <a className="drawer-whatsapp" href={WHATSAPP_DEFAULT} target="_blank" rel="noreferrer">
                <MessageCircle size={15} /> Chat on WhatsApp
              </a>
            </div>
          </nav>

          <div className="header-right-actions">
            <MealAlertBell />
            <Link href={bookingHref} className="btn-check-availability" onClick={closeMenu}>
              <CalendarCheck size={15} /> Check availability
            </Link>
            <Link href="/track" className={`header-track-link ${isUtilityActive("/track") ? "is-active" : ""}`} aria-current={isUtilityActive("/track") ? "page" : undefined} onClick={closeMenu}>
              <Search size={14} /> Track a booking
            </Link>
            <a href={WHATSAPP_DEFAULT} target="_blank" rel="noreferrer" className="btn-whatsapp-header">
              <MessageCircle size={16} /> <span>WhatsApp</span>
            </a>
            <button
              className="menu-toggle-btn"
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              aria-controls="site-primary-navigation"
            >
              {open ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>
      </header>

      {/* ---------------- Mobile sticky action bar ---------------- */}
      {showStickyBar && (
        <div className="site-sticky-bar">
          <Link href={bookingHref} className="site-sticky-primary" onClick={closeMenu}>
            <CalendarCheck size={16} /> Check availability
          </Link>
          <a
            className="site-sticky-whatsapp"
            href={whatsappLink("Hello Sunrise Motel, I would like to check availability.")}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle size={16} /> WhatsApp
          </a>
        </div>
      )}
    </div>
  );
}
