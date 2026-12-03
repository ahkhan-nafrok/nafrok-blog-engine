import type { TopicPacket } from "@/schemas/topic-packet";
import { ArticleRevisionDoc, type ArticleChecks, type CheckFailure, type CheckId, type LengthMode } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import type { WriterPack, WriterRules } from "@/schemas/writer/config";
import { findInjection } from "@/tools/text/untrusted";
import { parseCta, needsExtraCare } from "../contract";
import { wordRange } from "../length";
import { countBrandMentions } from "../text";
import { findNumbers, numberValues, readerText } from "./numbers";

/**
 * Engine 2, stage 3: post-checks C1 to C11 over the whole article (file 04, section 9). Pure code, no model.
 * Every check runs, every failure is listed (a few examples each), and any failure makes the article `held`.
 * Bump CHECKS_VERSION when what a check accepts changes; it is stored on every revision (ruleVersions.writerChecks).
 */
export const CHECKS_VERSION = 1;

export type CheckInput = {
  /** The revision as it will be stored. Its `checks` field is ignored (it is what this function produces). */
  revision: ArticleRevisionDoc;
  packet: TopicPacket;
  outline: Outline;
  insight?: string | undefined;
  lengthMode: LengthMode;
  config: { rules: WriterRules; pack: WriterPack };
};

const MAX_EXAMPLES = 3;
const clip = (s: string, n = 400): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const quote = (s: string, n = 80): string => `"${clip(s.replace(/\s+/g, " ").trim(), n)}"`;
const examples = (items: string[]): string =>
  items.slice(0, MAX_EXAMPLES).join(", ") + (items.length > MAX_EXAMPLES ? ` and ${items.length - MAX_EXAMPLES} more` : "");

/** Lower case, punctuation to spaces, single spaces, padded: phrase matching on word boundaries with `includes`. */
const norm = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** Words in text as the reader sees it (same idea as countWords, but returns the words). */
const wordsOf = (s: string): string[] => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,%₹/-]*/gu) ?? [];

/** Lines outside fenced code blocks, with their heading level (0 = not a heading). */
function lines(markdown: string): Array<{ text: string; level: number; heading: string }> {
  const out: Array<{ text: string; level: number; heading: string }> = [];
  let fence = false;
  for (const text of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(text)) { fence = !fence; out.push({ text, level: 0, heading: "" }); continue; }
    const m = fence ? null : /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/.exec(text);
    out.push({ text, level: m ? (m[1] ?? "").length : 0, heading: m ? (m[2] ?? "").trim() : "" });
  }
  return out;
}

/**
 * The body cut into the outline's sections. The intro is everything before the first outline heading; every other
 * section starts at its own "## heading" line. A heading that is missing gives `null` for that section.
 */
export function splitSections(body: string, outline: Outline): Array<{ id: string; text: string | null }> {
  const ls = lines(body);
  const starts = new Map<string, number>();
  for (const s of outline.sections) {
    if (s.kind === "intro") continue;
    const i = ls.findIndex((l) => l.level === 2 && l.heading.toLowerCase() === s.heading.trim().toLowerCase());
    if (i >= 0) starts.set(s.id, i);
  }
  const marks = [...starts.values()].sort((a, b) => a - b);
  const nextAfter = (i: number): number => marks.find((m) => m > i) ?? ls.length;
  return outline.sections.map((s) => {
    if (s.kind === "intro") return { id: s.id, text: ls.slice(0, marks[0] ?? ls.length).map((l) => l.text).join("\n").trim() };
    const at = starts.get(s.id);
    if (at === undefined) return { id: s.id, text: null };
    return { id: s.id, text: ls.slice(at + 1, nextAfter(at)).map((l) => l.text).join("\n").trim() };
  });
}

/** Sentences of plain text, each flagged when a [VERIFY] marker sits inside it or right after it. */
function sentences(text: string): Array<{ text: string; verified: boolean }> {
  // Abbreviation dots must not end a sentence: "Rs. 5" would otherwise lose its currency.
  const flat = text.replace(/\b(Rs|Mr|Mrs|Ms|Dr|No|Nos|approx)\.(?=\s)/gi, "$1").replace(/\b(e\.g|i\.e|etc)\.(?=\s)/gi, (m) => m.replace(/\./g, ""));
  const parts = flat.split(/(?<=[.!?])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
  return parts.map((p, i) => ({ text: p, verified: p.includes("[VERIFY]") || (parts[i + 1] ?? "").startsWith("[VERIFY]") }));
}

/** Rule statements that need a source on regulatory topics (C11). Narrow on purpose: false alarms teach people to ignore checks. */
const RULE_TERMS = /\b(mandatory|compulsory|by law|legally (required|bound|obliged)|penalt(y|ies)|fine of|section \d+|rule \d+|notified|circular|gst rate|tax rate|filing deadline|due date for filing|compliance requirement)\b/i;
const NAMED_ACT = /\b[A-Z][\p{L}]+(?: [A-Z][\p{L}]+)* Act\b/u;

/** Runs C1 to C11. Never throws; a check that cannot run reports a failure instead. */
export function runChecks(input: CheckInput): ArticleChecks {
  const { revision: r, packet, outline, config } = input;
  const { rules, pack } = config;
  const failures: CheckFailure[] = [];
  const notes: string[] = [];
  const fail = (id: CheckId, message: string) => failures.push({ id, message: clip(message) });
  const body = r.bodyMarkdown;
  const plain = readerText(body);
  const sections = splitSections(body, outline);

  // C1: the revision matches the stored schema.
  const parsed = ArticleRevisionDoc.safeParse(r);
  if (!parsed.success) {
    fail("C1", `revision does not match the schema: ${examples(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`))}`);
  }

  // C2: word count inside the range for the packet's search intent and the chosen length.
  // A human edit is the owner's call: length and structure differences are listed as notes, not failures.
  const human = r.source === "human";
  const range = wordRange(rules, packet.searchIntent, input.lengthMode);
  if (r.wordCount < range.min || r.wordCount > range.max) {
    const msg = `${r.wordCount} words; a ${packet.searchIntent} article (${input.lengthMode}) is expected at ${range.min} to ${range.max}`;
    if (human) notes.push(clip(`human edit: ${msg}`));
    else fail("C2", msg.replace("is expected at", "must be"));
  }

  // C3: every mustCover item is planned in a section, and every section is present and not empty.
  const covered = new Set(outline.sections.flatMap((s) => s.covers));
  const missing = packet.mustCover.map((t, i) => ({ t, i })).filter(({ i }) => !covered.has(i));
  if (missing.length) fail("C3", `mustCover items not covered by any section: ${examples(missing.map(({ t, i }) => `m${i + 1} ${quote(t, 60)}`))}`);
  const absent = sections.filter((s) => s.text === null).map((s) => s.id);
  const empty = sections.filter((s) => s.text !== null && readerText(s.text).trim() === "").map((s) => s.id);
  if (human) {
    if (absent.length) notes.push(clip(`human edit: planned sections whose heading is not in the body any more: ${examples(absent)}`));
    if (empty.length) notes.push(clip(`human edit: empty sections: ${examples(empty)}`));
  } else {
    if (absent.length) fail("C3", `sections missing from the body (heading not found): ${examples(absent)}`);
    if (empty.length) fail("C3", `empty sections: ${examples(empty)}`);
  }

  // C4: [VERIFY] markers within the limit and one claimsToVerify entry per marker.
  const markers = (body.match(/\[VERIFY\]/g) ?? []).length;
  if (markers > rules.checks.verifyMarkersMax) fail("C4", `${markers} [VERIFY] markers; at most ${rules.checks.verifyMarkersMax}`);
  if (markers !== r.claimsToVerify.length) fail("C4", `${markers} [VERIFY] markers but ${r.claimsToVerify.length} claims to verify; they must match`);

  // C5: every figure is backed by a key fact, the author's insight, a brand fact or the primary keyword, or is flagged.
  const backed = numberValues([
    ...packet.keyFacts.map((f) => f.statement),
    input.insight,
    ...pack.brandFacts.facts,
    packet.primaryKeyword,
    outline.title,
    ...outline.sections.map((s) => s.heading),
  ]);
  const isBacked = (n: { value: string; unit: boolean }): boolean => (n.unit ? backed.withUnit.has(n.value) : backed.all.has(n.value));
  const unbacked: string[] = [];
  for (const s of sentences(plain)) {
    if (s.verified) continue;
    for (const n of findNumbers(s.text)) {
      const counting = !n.unit && !n.decimal && Number(n.value) <= rules.checks.freeIntegerMax;
      if (!counting && !isBacked(n)) unbacked.push(`${n.raw} in ${quote(s.text, 70)}`);
    }
  }
  for (const n of findNumbers(r.title)) {
    const counting = !n.unit && !n.decimal && Number(n.value) <= rules.checks.freeIntegerMax;
    if (!counting && !isBacked(n)) unbacked.push(`${n.raw} in the title`);
  }
  if (unbacked.length) fail("C5", `numbers with no source (add [VERIFY] or remove): ${examples(unbacked)}`);

  // C6: no banned phrases (rules.json). Voice phrases from the pack are notes, not failures.
  const lower = `${r.title}\n${plain}`.toLowerCase();
  const banned = rules.bannedPhrases.filter((p) => lower.includes(p));
  if (banned.length) fail("C6", `banned phrases: ${examples(banned.map((p) => `"${p}"`))}`);
  const never = pack.neverSay.filter((p) => lower.includes(p.toLowerCase()));
  if (never.length) notes.push(clip(`phrases the writing pack avoids: ${never.map((p) => `"${p}"`).join(", ")}`));

  // C7: primary keyword in the title or the opening words, and not stuffed.
  const kw = norm(packet.primaryKeyword);
  if (kw.trim()) {
    const words = wordsOf(plain);
    const opening = norm(words.slice(0, rules.checks.keywordFirstWords).join(" "));
    if (!norm(r.title).includes(kw) && !opening.includes(kw)) {
      fail("C7", `the primary keyword ${quote(packet.primaryKeyword)} is not in the title or the first ${rules.checks.keywordFirstWords} words`);
    }
    const uses = norm(plain).split(kw).length - 1;
    const allowed = Math.max(2, Math.ceil(words.length / rules.checks.keywordMinGapWords));
    if (uses > allowed) fail("C7", `the primary keyword appears ${uses} times in ${words.length} words; at most ${allowed} (about once per ${rules.checks.keywordMinGapWords} words)`);
  }

  // C8: brand mentions within D9 (body allowance plus one in the closing section) and exactly one link: the call to action.
  const cta = parseCta(packet.suggestedCTA);
  const brand = countBrandMentions(body);
  const brandMax = rules.checks.brandMentionsMax + 1;
  if (brand > brandMax) fail("C8", `NAFROK is named ${brand} times; at most ${brandMax} (${rules.checks.brandMentionsMax} in the body plus one in the call to action)`);
  const links = [...body.matchAll(/\[([^\]]*)\]\(([^)\s]*)\)/g)].map((m) => m[2] ?? "");
  if (!cta) fail("C8", "the packet's call to action cannot be read");
  else {
    const ctaLinks = links.filter((u) => u === cta.url).length;
    const others = links.filter((u) => u !== cta.url);
    if (ctaLinks !== 1) fail("C8", `the call-to-action link appears ${ctaLinks} times; exactly once is required`);
    if (others.length) fail("C8", `links other than the call to action: ${examples(others)}`);
    const closing = sections.find((s) => outline.sections.find((o) => o.id === s.id)?.kind === "cta");
    if (!human && ctaLinks === 1 && closing?.text && !closing.text.includes(`](${cta.url})`)) fail("C8", "the call-to-action link is not in the closing section");
  }

  // C9: heading structure: H2 and H3 only, no skipped level, no duplicate headings, no duplicate paragraphs.
  const hs = lines(body).filter((l) => l.level > 0);
  const h1 = hs.filter((h) => h.level === 1).length;
  const deep = hs.filter((h) => h.level > 3).map((h) => quote(h.heading, 50));
  if (h1) fail("C9", `${h1} H1 heading(s) in the body; the title is the only H1`);
  if (deep.length) fail("C9", `headings deeper than H3: ${examples(deep)}`);
  let seenH2 = false;
  const orphans: string[] = [];
  for (const h of hs) {
    if (h.level === 2) seenH2 = true;
    if (h.level === 3 && !seenH2) orphans.push(quote(h.heading, 50));
  }
  if (orphans.length) fail("C9", `H3 before any H2 (skipped level): ${examples(orphans)}`);
  const headCount = new Map<string, number>();
  for (const h of hs) headCount.set(h.heading.toLowerCase(), (headCount.get(h.heading.toLowerCase()) ?? 0) + 1);
  const dupHeads = [...headCount].filter(([, n]) => n > 1).map(([h]) => quote(h, 50));
  if (dupHeads.length) fail("C9", `duplicate headings: ${examples(dupHeads)}`);
  const paraCount = new Map<string, number>();
  for (const p of body.split(/\n\s*\n/)) {
    const k = norm(readerText(p)).trim();
    if (k.split(" ").length >= 8) paraCount.set(k, (paraCount.get(k) ?? 0) + 1);
  }
  const dupParas = [...paraCount].filter(([, n]) => n > 1).map(([p]) => quote(p, 60));
  if (dupParas.length) fail("C9", `duplicate paragraphs: ${examples(dupParas)}`);

  // C10: nothing in the output reads like an instruction to a model.
  const injected: string[] = [];
  for (const [where, text] of [["title", r.title], ["summary", r.summary]] as const) if (findInjection(text)) injected.push(where);
  body.split(/\n\s*\n/).forEach((p, i) => { if (findInjection(p)) injected.push(`paragraph ${i + 1}`); });
  r.claimsToVerify.forEach((c, i) => { if (findInjection(c)) injected.push(`claim to verify ${i + 1}`); });
  if (injected.length) fail("C10", `text that reads like an instruction to a model in: ${examples(injected)}`);

  // C11: risky packets. Rule statements on regulatory topics carry [VERIFY]; open questions are listed for the reviewer.
  if (needsExtraCare(packet)) {
    if (r.unresolvedQuestions.length === 0) fail("C11", "a risky topic (regulatory, needs primary source or thin evidence) needs its open questions listed");
    if (packet.riskFlags.includes("regulatory") || packet.riskFlags.includes("needs_primary_source")) {
      const stated = sentences(plain).filter((s) => !s.verified && (RULE_TERMS.test(s.text) || NAMED_ACT.test(s.text))).map((s) => quote(s.text, 70));
      if (stated.length) fail("C11", `rule-like statements without [VERIFY] on a ${packet.riskFlags.includes("regulatory") ? "regulatory" : "primary-source"} topic: ${examples(stated)}`);
    }
  }

  // Notes for the human read-through (never failures).
  for (const a of packet.mustAvoid) notes.push(clip(`mustAvoid, check by reading: ${a}`));
  if (pack.status === "placeholder") notes.push("written with the PLACEHOLDER writing pack; voice and brand facts are not the owner's yet");
  if (packet.keyFacts.length === 0) notes.push("the brief had no key facts, so the article should contain no sourced figures");

  return { version: rules.version, passed: failures.length === 0, failures, notes };
}
