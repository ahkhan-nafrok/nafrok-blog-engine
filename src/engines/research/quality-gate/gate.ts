import type { ExistingTopic } from "@/tools/registry/check";
import { checkCandidate, type RegistryThresholds } from "@/tools/registry/check";
import { findInjection } from "@/tools/text/untrusted";
import { TopicPacket, type TopicDoc } from "@/schemas";
import { containsPhrase, countSentences, countWords, extractNumbers, normalizeForMatch, siteKey } from "./text";

/** Bump when a rule changes, so a stored packet says which gate accepted it. */
export const GATE_VERSION = 1;

export type GateId = "Q1" | "Q2" | "Q3" | "Q4" | "Q5" | "Q6" | "Q7" | "Q8" | "Q9" | "Q10" | "Q11" | "Q12";
export type GateFailure = { id: GateId; message: string };
export type GateResult = { passed: boolean; failures: GateFailure[]; notes: string[]; packet: TopicPacket | null };

export type GateSettings = {
  descriptionMinWords: number;
  descriptionMaxWords: number;
  descriptionMinSentences: number;
  descriptionMaxSentences: number;
  mustCoverMin: number;
  mustCoverMax: number;
  mustAvoidMin: number;
  secondaryKeywordsMax: number;
  /** Independent SITES among the pages read (see Q8). */
  minIndependentSourceKinds: number;
  freshnessWindowDays: number;
  registry: RegistryThresholds;
};

export type GateContext = {
  topic: Pick<TopicDoc, "_id" | "normKey" | "slug" | "clusterKey" | "intent" | "verdict" | "evidence" | "sources">;
  /** Every topic in the registry (the topic itself is excluded here). */
  existing: ExistingTopic[];
  /** Hosts of official sources (feeds.json entries with primary: true). */
  primaryHosts: string[];
  now: Date;
};

const DAY_MS = 86_400_000;
const PRIMARY_SUFFIXES = [".gov.in", ".nic.in", ".gov"];

/** Q10: an official source is a host from feeds.json (primary: true), or a government domain. */
export function isPrimarySource(url: string, primaryHosts: string[]): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  if (PRIMARY_SUFFIXES.some((s) => host.endsWith(s))) return true;
  return primaryHosts.some((h) => host === h || host.endsWith(`.${h}`));
}

function allStrings(p: TopicPacket): string[] {
  const out: string[] = [
    p.workingTitle, p.description, p.targetReader, p.angle, p.suggestedCTA, p.primaryKeyword,
    ...p.secondaryKeywords, ...p.relatedQuestions, ...p.mustCover, ...p.mustAvoid, ...p.outlineGaps,
    ...p.keyFacts.map((f) => f.statement), ...p.sources.map((s) => s.title),
  ];
  if (p.trail) {
    out.push(p.trail.serpQuery, ...p.trail.relatedSearches, ...p.trail.peopleAlsoAsk);
    for (const page of p.trail.pages) out.push(page.title, ...page.headings.map((h) => h.text));
  }
  return out;
}

/**
 * Quality Gate Q1 to Q12 (file 03, B11). Pure and complete: every rule runs and every failure is reported, so one
 * look shows everything that is wrong with a packet. `candidate` is the packet exactly as it would be stored.
 */
export function runQualityGate(candidate: unknown, s: GateSettings, ctx: GateContext): GateResult {
  const failures: GateFailure[] = [];
  const notes: string[] = [];
  const fail = (id: GateId, message: string) => failures.push({ id, message });

  // Q1: structure.
  const parsed = TopicPacket.safeParse(candidate);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 6).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    return { passed: false, failures: [{ id: "Q1", message: `packet does not match the schema (${issues.join("; ")})` }], notes, packet: null };
  }
  const p = parsed.data;

  // Q2: the primary keyword is in the description or the working title.
  if (!containsPhrase(p.description, p.primaryKeyword) && !containsPhrase(p.workingTitle, p.primaryKeyword)) {
    fail("Q2", `the primary keyword "${p.primaryKeyword}" appears in neither the description nor the working title`);
  }

  // Q3: description length.
  const sentences = countSentences(p.description);
  const words = countWords(p.description);
  if (sentences < s.descriptionMinSentences || sentences > s.descriptionMaxSentences) {
    fail("Q3", `description has ${sentences} sentences (allowed ${s.descriptionMinSentences} to ${s.descriptionMaxSentences})`);
  }
  if (words < s.descriptionMinWords || words > s.descriptionMaxWords) {
    fail("Q3", `description has ${words} words (allowed ${s.descriptionMinWords} to ${s.descriptionMaxWords})`);
  }

  // Q4: scope lists.
  if (p.mustCover.length < s.mustCoverMin || p.mustCover.length > s.mustCoverMax) {
    fail("Q4", `mustCover has ${p.mustCover.length} items (allowed ${s.mustCoverMin} to ${s.mustCoverMax})`);
  }
  if (p.mustAvoid.length < s.mustAvoidMin) fail("Q4", `mustAvoid has ${p.mustAvoid.length} items (at least ${s.mustAvoidMin})`);
  if (p.secondaryKeywords.length > s.secondaryKeywordsMax) {
    fail("Q4", `secondaryKeywords has ${p.secondaryKeywords.length} items (at most ${s.secondaryKeywordsMax})`);
  }

  // Q5: every fact carries a source that is listed, and a retrieval date.
  const sourceUrls = new Set(p.sources.map((x) => x.url));
  for (const f of p.keyFacts) {
    if (!sourceUrls.has(f.sourceUrl)) fail("Q5", `a key fact cites ${f.sourceUrl}, which is not in sources`);
    if (Number.isNaN(f.retrievedAt.getTime())) fail("Q5", "a key fact has no valid retrieval date");
  }

  // Q6: secondary keywords and related questions come from a recorded source (the trail of this packet).
  if (!p.trail) {
    fail("Q6", "the packet has no source trail, so keywords and questions cannot be traced");
  } else {
    const recorded = new Set([...p.trail.relatedSearches, ...p.trail.peopleAlsoAsk].map(normalizeForMatch));
    for (const k of p.secondaryKeywords) if (!recorded.has(normalizeForMatch(k))) fail("Q6", `secondary keyword "${k}" is not in any recorded source`);
    for (const q of p.relatedQuestions) if (!recorded.has(normalizeForMatch(q))) fail("Q6", `related question "${q}" is not in any recorded source`);
  }

  // Q7: every number in the description or mustCover is backed by a key fact, by evidence, or is part of the keyword.
  const backed = new Set<string>();
  const backingText = [
    p.primaryKeyword,
    ...p.keyFacts.map((f) => f.statement),
    ...ctx.topic.evidence.map((e) => `${String(e.value)} ${e.source}`),
  ].join(" \n ");
  for (const n of extractNumbers(backingText)) backed.add(n);
  const claimed = new Set([...extractNumbers(p.description), ...p.mustCover.flatMap(extractNumbers)]);
  for (const n of claimed) if (!backed.has(n)) fail("Q7", `the number ${n} is not in any key fact or evidence entry`);

  // Q8: independent sources. Provisional: counted as distinct SITES among the pages read. Too few is not a failure;
  // the packet must carry thin_evidence so the human reading it knows (file 03, B11: "or mark thin_evidence").
  const sites = new Set(p.sources.map((x) => siteKey(x.url)));
  if (sites.size < s.minIndependentSourceKinds) {
    if (p.riskFlags.includes("thin_evidence")) notes.push(`thin evidence: ${sites.size} independent site(s) read, ${s.minIndependentSourceKinds} wanted`);
    else fail("Q8", `only ${sites.size} independent site(s) in sources and the packet is not flagged thin_evidence`);
  }

  // Q9: the registry re-check is clean. An overlap the human already saw when approving is accepted; anything new is not.
  const others = ctx.existing.filter((e) => e._id !== ctx.topic._id);
  const verdict = checkCandidate(
    {
      normKey: ctx.topic.normKey,
      ...(ctx.topic.slug ? { slug: ctx.topic.slug } : {}),
      ...(ctx.topic.clusterKey ? { clusterKey: ctx.topic.clusterKey } : {}),
      ...(ctx.topic.intent ? { intent: ctx.topic.intent } : {}),
    },
    others,
    s.registry,
    ctx.now,
  );
  if (verdict.verdict !== "OK") {
    const seen = new Set(ctx.topic.verdict?.matchedTopicIds ?? []);
    const acceptedBefore = verdict.verdict === "CANNIBALIZATION_RISK" && verdict.matchedTopicIds.every((id) => seen.has(id));
    if (acceptedBefore) notes.push("overlap with existing topics was already shown when this topic was approved");
    else fail("Q9", `registry re-check says ${verdict.verdict} (${verdict.ruleId}) against ${verdict.matchedTopicIds.join(", ") || "-"}`);
  }

  // Q10: regulatory topics need an official source.
  if (p.topicType === "regulatory" || p.riskFlags.includes("regulatory")) {
    if (!p.sources.some((x) => isPrimarySource(x.url, ctx.primaryHosts))) fail("Q10", "a regulatory topic needs a primary (official) source URL, and none of the pages read is one");
  }

  // Q11: trending topics expire, and their source is recent.
  if (p.topicType === "trending") {
    if (!p.expiresAt) fail("Q11", "a trending topic needs an expiry date");
    else if (p.expiresAt.getTime() <= ctx.now.getTime()) fail("Q11", "the trending topic has already expired");
    const newest = Math.max(0, ...ctx.topic.sources.map((x) => x.seenAt.getTime()));
    if (newest < ctx.now.getTime() - s.freshnessWindowDays * DAY_MS) fail("Q11", `no source for this trending topic is newer than ${s.freshnessWindowDays} days`);
  }

  // Q12: nothing that reads like an instruction to a model.
  for (const text of allStrings(p)) {
    const hit = findInjection(text);
    if (hit) {
      fail("Q12", `text that looks like a prompt injection (${hit}): "${text.slice(0, 80)}"`);
      break;
    }
  }

  return { passed: failures.length === 0, failures, notes, packet: p };
}
