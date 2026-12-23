import { createHash } from "node:crypto";

/** Stable JSON: object keys sorted, undefined dropped, so the same content always gives the same text. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (v && typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** SHA-256 (64 hex characters) of the stable form. This is the approval fingerprint. */
export function sha256(v: unknown): string {
  return createHash("sha256").update(stable(v)).digest("hex");
}
