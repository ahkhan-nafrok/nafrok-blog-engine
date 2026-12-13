import type { Notice } from "../notices";

/** Engine 3's own closed list of messages (the shared notices.ts stays untouched). Only these codes are ever shown. */
const SEO_NOTICES: Record<string, Notice> = {
  seo_saved: { tone: "ok", text: "Saved. A new SEO version was created from your changes. No model was used and the article was not touched." },
  seo_unchanged: { tone: "ok", text: "Nothing to save: those values are already in place." },
  seo_requested: { tone: "ok", text: "Requested. It runs in the background, usually within a minute; reload this page to follow it." },
  seo_not_sent: { tone: "error", text: "Could not reach Inngest, so nothing was started. Nothing was changed." },
  seo_paused: { tone: "ok", text: "Engine 3 is paused: it starts nothing new." },
  seo_resumed: { tone: "ok", text: "Engine 3 is running." },
  seo_bad_request: { tone: "warn", text: "That request was not understood. Nothing was changed." },
  seo_not_found: { tone: "error", text: "That article no longer exists or is not drafted." },
};

export function seoNoticeFor(code: string | undefined): Notice | null {
  return (code && Object.hasOwn(SEO_NOTICES, code) ? SEO_NOTICES[code] : null) ?? null;
}
