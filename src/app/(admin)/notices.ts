export type NoticeTone = "ok" | "warn" | "error";
export type Notice = { tone: NoticeTone; text: string };

/**
 * Actions redirect with ?r=<code>. Only codes in this closed list produce a message, so nothing a visitor puts in the
 * URL is ever shown on the page.
 */
const NOTICES: Record<string, Notice> = {
  // topics
  approved: { tone: "ok", text: "Approved. Phase B has been told to start the brief." },
  approved_no_event: {
    tone: "warn",
    text: "Approved, but the Phase B trigger could not be sent. The topic stays approved; nothing is lost.",
  },
  rejected: { tone: "ok", text: "Rejected. The registry will not resurface it for 90 days." },
  deferred: { tone: "ok", text: "Deferred. It can resurface after 30 days." },
  reopened: { tone: "ok", text: "Reopened and put back on the shortlist." },
  stale: { tone: "warn", text: "That topic was changed somewhere else first. Nothing was changed; the page shows its current state." },
  not_allowed: { tone: "warn", text: "That decision is not allowed for the topic's current status." },
  note_required: { tone: "warn", text: "A note is required to reopen a topic." },
  note_too_long: { tone: "warn", text: "The note is too long (500 characters at most)." },
  not_found: { tone: "error", text: "That topic no longer exists." },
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
