import { NextResponse } from "next/server";
import { db } from "@/db";
import { appSettingsTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { requireMotelManager } from "@/lib/desk-auth";
import { readSession } from "@/lib/staff-auth";
import { forgetSettings } from "@/lib/settings";
import { readSiteContent } from "@/lib/site-content";
import { DEFAULT_SITE_CONTENT, normalizeSiteContentValue, SITE_CONTENT_FIELDS } from "@/lib/site-content-defaults";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const denied = requireMotelManager(user);
  if (denied) return denied;
  try {
    return NextResponse.json({ content: await readSiteContent(), defaults: DEFAULT_SITE_CONTENT });
  } catch (error) {
    console.error("Could not load editable website copy:", error);
    return NextResponse.json({ error: "Could not load website copy." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await readSession(request);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const denied = requireMotelManager(user);
  if (denied) return denied;

  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body) || !("content" in body)) {
      return NextResponse.json({ error: "Website content is required." }, { status: 400 });
    }
    const rawContent = (body as { content: unknown }).content;
    if (!rawContent || typeof rawContent !== "object" || Array.isArray(rawContent)) {
      return NextResponse.json({ error: "Website content must be an object." }, { status: 400 });
    }
    const input = rawContent as Record<string, unknown>;
    const updates: { field: keyof typeof DEFAULT_SITE_CONTENT; settingKey: string; value: string }[] = [];
    for (const field of SITE_CONTENT_FIELDS) {
      if (!(field.field in input)) continue;
      const value = normalizeSiteContentValue(field.field, input[field.field]);
      if (value === null) {
        return NextResponse.json({ error: `Enter ${field.label.toLowerCase()} text within ${field.maxLength} characters.` }, { status: 400 });
      }
      updates.push({ field: field.field, settingKey: field.settingKey, value });
    }
    if (updates.length === 0) return NextResponse.json({ error: "No editable website copy was provided." }, { status: 400 });

    await db.transaction(async (tx) => {
      for (const update of updates) {
        await tx.insert(appSettingsTable).values({ key: update.settingKey, value: update.value, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: appSettingsTable.key,
            set: { value: update.value, updatedAt: new Date() },
          });
      }
    });
    forgetSettings();

    await logAudit({
      action: "site_content.updated",
      entity: "site_content",
      summary: `${user.name} updated public website copy (${updates.map((update) => update.field).join(", ")}).`,
      actor: "manager",
      actorLabel: `${user.staffCode} — ${user.name}`,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      ip: clientIp(request),
      metadata: { changedFields: updates.map((update) => update.field) },
    });

    return NextResponse.json({ content: await readSiteContent() });
  } catch (error) {
    console.error("Could not save editable website copy:", error);
    return NextResponse.json({ error: "Could not save website copy." }, { status: 500 });
  }
}
