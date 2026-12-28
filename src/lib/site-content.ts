import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { appSettingsTable } from "@/db/schema";
import { DEFAULT_SITE_CONTENT, SITE_CONTENT_FIELDS, type SiteContent } from "@/lib/site-content-defaults";

export { DEFAULT_SITE_CONTENT, SITE_CONTENT_FIELDS, normalizeSiteContentValue } from "@/lib/site-content-defaults";

export async function readSiteContent(): Promise<SiteContent> {
  const rows = await db.select({ key: appSettingsTable.key, value: appSettingsTable.value })
    .from(appSettingsTable)
    .where(inArray(appSettingsTable.key, SITE_CONTENT_FIELDS.map((field) => field.settingKey)));
  const saved = new Map(rows.map((row) => [row.key, row.value]));
  const content = { ...DEFAULT_SITE_CONTENT };
  for (const field of SITE_CONTENT_FIELDS) {
    const value = saved.get(field.settingKey);
    if (value === undefined) continue;
    const normalized = value.trim();
    if (normalized.length <= field.maxLength && (!field.required || normalized.length > 0)) {
      content[field.field] = normalized;
    }
  }
  return content;
}
