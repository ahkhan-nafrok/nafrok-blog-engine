import type { TopicPacket } from "@/schemas/topic-packet";

/**
 * The ONLY place Engine 2 states what it expects from an Engine 1 Topic Packet (file 04, section 2).
 * Everything else in the writer reads the packet through these helpers, so if Engine 1 ever changes the packet,
 * one file and one test (tests/unit/writer-contract.test.ts) show it.
 * Plain TypeScript: copied helpers only, no import from Engine 1 code (the packet TYPE comes from the shared schema).
 */

export type Cta = { text: string; serviceName: string; url: string };

/**
 * Engine 1 writes the call to action as: `Sentence. (Service name, https://nafrok.com/services/slug)`.
 * Returns null when the text does not follow that shape; the start step then refuses the packet instead of guessing.
 */
export function parseCta(suggestedCTA: string): Cta | null {
  const m = /^(.*\S)\s*\(([^()]+?),\s*(https?:\/\/[^\s()]+)\)\s*$/s.exec(suggestedCTA.trim());
  if (!m) return null;
  const text = (m[1] ?? "").trim();
  const serviceName = (m[2] ?? "").trim();
  const url = (m[3] ?? "").trim();
  if (!text || !serviceName || !url) return null;
  try {
    new URL(url);
  } catch {
    return null;
  }
  return { text, serviceName, url };
}

export const MUST_COVER_MIN = 1;
export const MUST_COVER_MAX = 12;

/**
 * What the writer needs on top of the schema. An empty list means the packet is usable.
 * Engine 1's Quality Gate already enforces most of this; this is Engine 2 not trusting that blindly.
 */
export function packetProblems(p: TopicPacket): string[] {
  const out: string[] = [];
  if (p.description.trim().length < 40) out.push("description is too short to brief a writer");
  if (p.mustCover.length < MUST_COVER_MIN || p.mustCover.length > MUST_COVER_MAX) {
    out.push(`mustCover has ${p.mustCover.length} items (expected ${MUST_COVER_MIN} to ${MUST_COVER_MAX})`);
  }
  if (p.mustAvoid.length < 1) out.push("mustAvoid is empty");
  if (!p.primaryKeyword.trim()) out.push("primaryKeyword is empty");
  if (!parseCta(p.suggestedCTA)) out.push("suggestedCTA is not in the form: sentence. (Service, https://url)");
  return out;
}

/** True when the packet's risk flags ask for stricter handling (checks C11, rule W8/W14). */
export function needsExtraCare(p: TopicPacket): boolean {
  return p.riskFlags.some((f) => f === "regulatory" || f === "needs_primary_source" || f === "thin_evidence");
}
