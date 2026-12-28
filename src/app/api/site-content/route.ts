import { NextResponse } from "next/server";
import { readSiteContent } from "@/lib/site-content";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ content: await readSiteContent() }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    console.error("Could not load public website copy:", error);
    return NextResponse.json({ error: "Could not load website copy." }, { status: 500 });
  }
}
