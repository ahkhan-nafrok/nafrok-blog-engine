export type NoticeTone = "ok" | "warn" | "error";
export type Notice = { tone: NoticeTone; text: string };

/**
 * Actions redirect with ?r=<code>. Only codes in this closed list produce a message, so nothing a visitor puts in the
 * URL is ever shown on the page.
 */
const NOTICES: Record<string, Notice> = {
  // topics
  approved: { tone: "ok", text: "Approved. The brief starts automatically; follow it on the Briefs page." },
  approved_no_event: {
    tone: "warn",
    text: "Approved, but the brief trigger could not be sent. The topic stays approved; press \"Make brief now\" on the Briefs page.",
  },
  rejected: { tone: "ok", text: "Rejected. The registry will not resurface it for 90 days." },
  deferred: { tone: "ok", text: "Deferred. It can resurface after 30 days." },
  reopened: { tone: "ok", text: "Reopened and put back on the shortlist." },
  stale: { tone: "warn", text: "That item was changed somewhere else first. Nothing was changed; the page shows its current state." },
  not_allowed: { tone: "warn", text: "That decision is not allowed for the item's current status." },
  note_required: { tone: "warn", text: "A note is required for that action." },
  note_too_long: { tone: "warn", text: "The note is too long (500 characters at most)." },
  not_found: { tone: "error", text: "That topic no longer exists." },
  // briefs
  brief_sent: { tone: "ok", text: "Brief requested. It takes about a minute; reload this page to follow it." },
  brief_not_sent: { tone: "error", text: "Could not reach Inngest, so no brief was started. Nothing was changed." },
  brief_not_allowed: { tone: "warn", text: "That topic is not waiting for a brief (it already has one, or its status changed)." },
  queued: { tone: "ok", text: "Approved for writing. The topic is queued." },
  sent_back: { tone: "ok", text: "Sent back. The topic is approved again and waits for a new brief; press \"Make brief now\" when ready." },
  // dashboard
  run_sent: { tone: "ok", text: "Research run requested. It starts in a few seconds; refresh to follow it." },
  run_failed: { tone: "error", text: "Could not reach Inngest, so no run was started. Check the Inngest keys and the dev server." },
  resume_sent: { tone: "ok", text: "Resume requested for that run." },
  resume_not_allowed: { tone: "warn", text: "That run cannot be resumed (it finished, is still running, or does not exist)." },
  paused_block: { tone: "warn", text: "Engine 1 is paused. Resume it first; a paused engine would skip the run." },
  paused_on: { tone: "ok", text: "Engine 1 paused. Running steps stop at their next check." },
  paused_off: { tone: "ok", text: "Engine 1 resumed." },
  // shared
  bad_request: { tone: "error", text: "That request was not understood. Nothing was changed." },
};

export function noticeFor(code: string | undefined): Notice | null {
  return code && Object.hasOwn(NOTICES, code) ? (NOTICES[code] ?? null) : null;
}