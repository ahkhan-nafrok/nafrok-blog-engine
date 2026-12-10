import { createHash } from "node:crypto";

/** Stable JSON: object keys sorted, so the same content always gives the same text. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** What decides whether a packet would come out the same: the article text, the brief version, every rule version, your overrides, the drafter. */
export function inputHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stable(parts)).digest("hex").slice(0, 32);
}
