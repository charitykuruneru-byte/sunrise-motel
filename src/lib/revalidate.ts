// ONE PLACE THAT DECIDES WHAT MUST BE RE-RENDERED AFTER A WRITE.
//
// Write APIs use this shared path list so the next visit to any affected page
// renders fresh server data instead of reusing stale route output.
//
// Route-handler revalidation does not push updates into already-open tabs or
// refetch client-owned state; those views need their own refresh or polling.
import { revalidatePath } from "next/cache";

/** Every page that can show content from the database. */
const LIVE_PATHS = [
  "/", // landing: availability, what's on, gallery strip, reviews
  "/stay", // rooms + rates
  "/gallery", // gallery images
  "/dine", // menu
  "/unwind", // events
  "/connect",
  "/room",
  "/track",
  "/review",
  "/app", // guest app shell
  "/admin", // manager portal
  "/desk", // front desk
] as const;

/**
 * Call this after successful writes that can affect content elsewhere in the app.
 * Revalidation invalidates cached output; it does not rebuild pages immediately.
 */
export function revalidateLiveContent() {
  for (const path of LIVE_PATHS) revalidatePath(path);
  // The layout segment clears the shared shell/RSC payload for the whole branch,
  // so a prefetched route cannot be handed a stale copy of the page.
  revalidatePath("/", "layout");
  revalidatePath("/admin", "layout");
  revalidatePath("/desk", "layout");
}

/** The public, guest-facing subset — used by writes that cannot touch the portals. */
export function revalidatePublicContent() {
  for (const path of ["/", "/stay", "/gallery", "/dine", "/unwind", "/connect", "/room", "/track"] as const) {
    revalidatePath(path);
  }
}
