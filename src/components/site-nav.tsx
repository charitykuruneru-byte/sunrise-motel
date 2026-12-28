"use client";

import {
  BedDouble,
  BriefcaseBusiness,
  CalendarCheck,
  ChevronDown,
  Home,
  Layers,
  Mail,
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
import { DEFAULT_SITE_CONTENT, type SiteContent } from "@/lib/site-content-defaults";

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

type NavItem = { key: string; labelKey: keyof SiteContent; href: string; icon: typeof Home };

const PRIMARY: NavItem[] = [
  { key: "Home", labelKey: "navHome", href: "/", icon: Home },
  { key: "Stay", labelKey: "navRooms", href: "/stay", icon: BedDouble },
  { key: "Dine", labelKey: "navFoodMenu", href: "/menu", icon: Utensils },
  { key: "Unwind", labelKey: "navEvents", href: "/unwind", icon: Waves },
  { key: "Connect", labelKey: "navWifi", href: "/connect", icon: Wifi },
  { key: "Gallery", labelKey: "navExplore", href: "/gallery", icon: Layers },
  { key: "Contact", labelKey: "navContact", href: "/contact", icon: Mail },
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
  const [openDropdown, setOpenDropdown] = useState(false);
  const [copy, setCopy] = useState(DEFAULT_SITE_CONTENT);

  useEffect(() => {
    let active = true;
    void fetch("/api/site-content", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load website navigation labels.");
        const data = await response.json() as { content?: Partial<SiteContent> };
        if (active && data.content) setCopy((current) => ({ ...current, ...data.content }));
      })
      .catch((error) => console.error("Could not load website navigation labels:", error));
    return () => { active = false; };
  }, []);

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
  const closeMenu = () => {
    setOpen(false);
    setOpenDropdown(false);
  };

  useEffect(() => {
    if (!open && !openDropdown) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setOpenDropdown(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, openDropdown]);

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
                      <Icon size={16} /> {copy[item.labelKey]}
                    </span>
                  </Link>
                );
              })}
              <div
                className={`site-nav-dropdown ${openDropdown ? "is-open" : ""}`}
                onMouseEnter={() => {
                  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) setOpenDropdown(true);
                }}
                onMouseLeave={() => {
                  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) setOpenDropdown(false);
                }}
                onBlur={(event) => {
                  const target = event.relatedTarget;
                  if (!(target instanceof Node) || !event.currentTarget.contains(target)) setOpenDropdown(false);
                }}
              >
                <button
                  type="button"
                  className="site-nav-dropdown-toggle"
                  aria-expanded={openDropdown}
                  aria-controls="site-booking-menu"
                  onFocus={() => {
                    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) setOpenDropdown(true);
                  }}
                  onClick={() => {
                    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) setOpenDropdown(true);
                    else setOpenDropdown((current) => !current);
                  }}
                >
                  <CalendarCheck size={16} />
                  <span>{copy.navBookStay}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
                <div
                  className="site-nav-dropdown-panel"
                  id="site-booking-menu"
                  role="group"
                  aria-label="Booking and guest services"
                >
                  <Link href={bookingHref} className="site-nav-dropdown-link" onClick={closeMenu}><CalendarCheck size={15} /> Check availability</Link>
                  <Link href="/track" className={`site-nav-dropdown-link ${isUtilityActive("/track") ? "is-active" : ""}`} aria-current={isUtilityActive("/track") ? "page" : undefined} onClick={closeMenu}><Search size={15} /> Track a booking</Link>
                  <Link href="/quote" className={`site-nav-dropdown-link ${isUtilityActive("/quote") ? "is-active" : ""}`} aria-current={isUtilityActive("/quote") ? "page" : undefined} onClick={closeMenu}><BriefcaseBusiness size={15} /> Corporate bookings</Link>
                  <Link href="/app" className={`site-nav-dropdown-link ${isUtilityActive("/app") ? "is-active" : ""}`} aria-current={isUtilityActive("/app") ? "page" : undefined} onClick={closeMenu}><Smartphone size={15} /> Download the app</Link>
                  <Link href="/room" className={`site-nav-dropdown-link ${isUtilityActive("/room") ? "is-active" : ""}`} aria-current={isUtilityActive("/room") ? "page" : undefined} onClick={closeMenu}><BedDouble size={15} /> Room service &amp; support</Link>
                </div>
              </div>
            </div>

            <div className="nav-staff-section" role="group" aria-label="Staff access">
              <p className="nav-drawer-section-label">Staff</p>
              <Link href="/admin" className={`nav-utility-link admin-nav-link ${isUtilityActive("/admin") ? "is-active" : ""}`} aria-current={isUtilityActive("/admin") ? "page" : undefined} onClick={closeMenu}>
                <ShieldCheck size={15} /> Manager portal
              </Link>
            </div>

          </nav>

          <div className="header-right-actions">
            <MealAlertBell />
            <Link href={bookingHref} className="btn-check-availability" onClick={closeMenu}>
              <CalendarCheck size={15} /> Check availability
            </Link>
            <Link href="/admin" className={`header-manager-link ${isUtilityActive("/admin") ? "is-active" : ""}`} aria-current={isUtilityActive("/admin") ? "page" : undefined} onClick={closeMenu}>
              <ShieldCheck size={15} /> Manager portal
            </Link>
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
