/** Times are stored in UTC and shown in the owner's local time (file 01, section 9.5). */
export const ADMIN_TIMEZONE = "Asia/Kolkata";

const when = new Intl.DateTimeFormat("en-IN", { timeZone: ADMIN_TIMEZONE, dateStyle: "medium", timeStyle: "short" });

export function formatWhen(d: Date | undefined | null): string {
  return d ? when.format(d) : "-";
}

/**
 * Links in the dashboard come from fetched pages and feeds (untrusted). Only plain http(s) URLs become links;
 * anything else (javascript:, data:, a malformed string) is shown as text instead.
 */
export function safeHttpUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

export function percent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}
