export type SiteContent = {
  navHome: string;
  navRooms: string;
  navFoodMenu: string;
  navEvents: string;
  navWifi: string;
  navExplore: string;
  navBookStay: string;
  navContact: string;
  galleryEyebrow: string;
  galleryTitle: string;
  galleryIntro: string;
  contactTitle: string;
  contactIntro: string;
};

export const DEFAULT_SITE_CONTENT: SiteContent = {
  navHome: "Home",
  navRooms: "Rooms",
  navFoodMenu: "Our Food Menu",
  navEvents: "Events",
  navWifi: "Wi-Fi",
  navExplore: "Explore the Motel",
  navBookStay: "Book & Stay",
  navContact: "Contact",
  galleryEyebrow: "EXPLORE THE MOTEL",
  galleryTitle: "Come in. Take a look around.",
  galleryIntro: "A glimpse of the rooms, meals, garden and small moments that make a stay at Sunrise Motel feel like home.",
  contactTitle: "Talk to our team.",
  contactIntro: "Ask about a stay, a meal, an event or anything else. Call or message us directly, or send a note using the form.",
};

export const SITE_CONTENT_FIELDS: {
  field: keyof SiteContent;
  settingKey: string;
  label: string;
  maxLength: number;
  required: boolean;
}[] = [
  { field: "navHome", settingKey: "SITE_NAV_HOME", label: "Home", maxLength: 40, required: true },
  { field: "navRooms", settingKey: "SITE_NAV_ROOMS", label: "Rooms", maxLength: 40, required: true },
  { field: "navFoodMenu", settingKey: "SITE_NAV_FOOD_MENU", label: "Food menu", maxLength: 50, required: true },
  { field: "navEvents", settingKey: "SITE_NAV_EVENTS", label: "Events", maxLength: 40, required: true },
  { field: "navWifi", settingKey: "SITE_NAV_WIFI", label: "Wi-Fi", maxLength: 30, required: true },
  { field: "navExplore", settingKey: "SITE_NAV_EXPLORE", label: "Explore", maxLength: 50, required: true },
  { field: "navBookStay", settingKey: "SITE_NAV_BOOK_STAY", label: "Booking menu", maxLength: 40, required: true },
  { field: "navContact", settingKey: "SITE_NAV_CONTACT", label: "Contact", maxLength: 30, required: true },
  { field: "galleryEyebrow", settingKey: "SITE_GALLERY_EYEBROW", label: "Gallery eyebrow", maxLength: 40, required: true },
  { field: "galleryTitle", settingKey: "SITE_GALLERY_TITLE", label: "Gallery title", maxLength: 90, required: true },
  { field: "galleryIntro", settingKey: "SITE_GALLERY_INTRO", label: "Gallery introduction", maxLength: 400, required: false },
  { field: "contactTitle", settingKey: "SITE_CONTACT_TITLE", label: "Contact title", maxLength: 90, required: true },
  { field: "contactIntro", settingKey: "SITE_CONTACT_INTRO", label: "Contact introduction", maxLength: 400, required: false },
];

export function normalizeSiteContentValue(fieldName: string, value: unknown): string | null {
  const field = SITE_CONTENT_FIELDS.find((entry) => entry.field === fieldName);
  if (!field || typeof value !== "string") return null;
  const normalized = value.trim();
  if (normalized.length > field.maxLength || (field.required && normalized.length === 0) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(normalized)) {
    return null;
  }
  return normalized;
}
