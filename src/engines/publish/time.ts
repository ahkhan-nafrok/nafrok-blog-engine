/** Dates: stored as UTC, shown to the public as ISO 8601 with the site's fixed offset (+05:30). India has no daylight saving. */

function offsetMinutes(offset: string): number {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  if (!m) throw new Error(`bad utc offset "${offset}"`);
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** 2026-12-17T03:54:00+05:30 */
export function isoWithOffset(d: Date, offset: string): string {
  const shifted = new Date(d.getTime() + offsetMinutes(offset) * 60_000);
  return `${shifted.toISOString().slice(0, 19)}${offset}`;
}

/** Parses a "datetime-local" value ("2026-12-20T10:30") entered in the site's time zone. Null when it is not a real date and time. */
export function parseLocalDateTime(value: string, offset: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi) - offsetMinutes(offset) * 60_000;
  const back = new Date(utc + offsetMinutes(offset) * 60_000);
  // Reject 2026-02-31 and similar: the date must survive the round trip.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || back.getUTCMinutes() !== mi) return null;
  return new Date(utc);
}

/** Null when the time is acceptable, otherwise the reason in plain words. */
export function scheduleProblem(at: Date, now: Date, s: { minLeadMinutes: number; maxLeadDays: number }): string | null {
  const lead = at.getTime() - now.getTime();
  if (lead < s.minLeadMinutes * 60_000) return `Choose a time at least ${s.minLeadMinutes} minutes from now.`;
  if (lead > s.maxLeadDays * 86_400_000) return `Choose a time within ${s.maxLeadDays} days.`;
  return null;
}
