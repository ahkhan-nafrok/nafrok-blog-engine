import type { TopicPacket } from "@/schemas/topic-packet";
import { revisionId, type ArticleRevisionDoc, type DraftUnitDoc, type LengthMode } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import type { WriterConfig } from "@/lib/config/engine-2";
import { assembleDraft } from "../draft/assemble";
import { parseCta } from "../contract";
import { CHECKS_VERSION, runChecks } from "./run";

export type BuildRevisionInput = {
  articleId: string;
  topicId: string;
  siteId: string;
  /** 1 for the first Engine 2 revision. */
  revision: number;
  packet: TopicPacket;
  outline: Outline;
  /** Every stored unit of the article (any order; assembleDraft checks they are complete). */
  units: DraftUnitDoc[];
  insight?: string | undefined;
  lengthMode: LengthMode;
  config: WriterConfig;
  promptVersions: { outline: number; draft: number };
  /** Deployment names that wrote the article. */
  models: string[];
  /**
   * Whole-article usage, normally the run totals from usageLogs (outline + every unit + paid retries).
   * When absent, the units' own totals are used (they leave out the outline call).
   */
  usage?: { inputTokens: number; outputTokens: number; costUsd: number } | undefined;
  now: Date;
};

export type BuiltRevision = {
  revision: ArticleRevisionDoc;
  status: "drafted" | "held";
  /** One line for the article's statusHistory. */
  note: string;
};

/**
 * Code-written open questions for the human reviewer, from the packet's risk flags. Deterministic: the model never writes
 * these, so a risky topic always arrives with its warnings attached (rule W11, check C11).
 */
export function unresolvedQuestionsFor(packet: TopicPacket): string[] {
  const out: string[] = [];
  const flags = new Set(packet.riskFlags);
  if (flags.has("regulatory")) out.push("Regulatory topic: confirm every legal, tax or compliance statement against an official source before publishing.");
  if (flags.has("needs_primary_source")) out.push("The brief has no primary source for this topic: add one for the main claims, or keep them general.");
  if (flags.has("thin_evidence")) out.push("The brief was built from fewer than two distinct sites: check that the article's general claims hold.");
  if (flags.has("time_sensitive")) {
    const until = packet.expiresAt ? ` (the brief expires ${packet.expiresAt.toISOString().slice(0, 10)})` : "";
    out.push(`Time-sensitive topic: confirm the article is still current before publishing${until}.`);
  }
  return out;
}

/** Source pages of the key facts the article used. The model only gave fact numbers; URLs come from the packet. */
export function sourcesFor(packet: TopicPacket, factsUsed: number[]): Array<{ url: string; title?: string }> {
  const seen = new Set<string>();
  const out: Array<{ url: string; title?: string }> = [];
  for (const n of factsUsed) {
    const url = packet.keyFacts[n - 1]?.sourceUrl;
    if (!url || seen.has(url)) continue;
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
    } catch {
      continue;
    }
    seen.add(url);
    const title = packet.sources.find((s) => s.url === url)?.title;
    out.push(title ? { url, title } : { url });
  }
  return out;
}

/** The sentence that holds the call-to-action link, or the packet's sentence when the link is not found. */
export function ctaSentence(body: string, packet: TopicPacket): string {
  const cta = parseCta(packet.suggestedCTA);
  if (!cta) return "";
  const line = body.split("\n").find((l) => l.includes(`](${cta.url})`));
  if (!line) return cta.text;
  const parts = line.split(/(?<=[.!?])\s+/);
  return (parts.find((p) => p.includes(`](${cta.url})`)) ?? line).trim().slice(0, 400);
}

/**
 * Engine 2, finish (pure part): assembles the stored units into revision N, runs checks C1 to C11 and decides
 * drafted or held. Throws only when units are missing (assembleDraft never builds a partial article).
 * Saving it (ArticleStore.finish) and the topic transition belong to the workflow (Phase 6).
 */
export function buildRevision(input: BuildRevisionInput): BuiltRevision {
  const { packet, outline, config } = input;
  const draft = assembleDraft(outline, input.units);
  const usage = input.usage ?? { inputTokens: draft.inputTokens, outputTokens: draft.outputTokens, costUsd: draft.costUsd };
  const candidate: ArticleRevisionDoc = {
    _id: revisionId(input.articleId, input.revision),
    articleId: input.articleId,
    topicId: input.topicId,
    siteId: input.siteId,
    revision: input.revision,
    source: "engine2",
    title: outline.title,
    summary: outline.summary,
    bodyMarkdown: draft.markdown,
    sourcesUsed: sourcesFor(packet, draft.factsUsed),
    claimsToVerify: draft.claimsToVerify,
    unresolvedQuestions: unresolvedQuestionsFor(packet),
    wordCount: draft.words,
    ctaUsed: ctaSentence(draft.markdown, packet),
    checks: { version: config.rules.version, passed: true, failures: [], notes: [] },
    ruleVersions: {
      writerLimits: config.limits.version,
      writerRules: config.rules.version,
      writerPack: config.pack.version,
      writerOutlinePrompt: input.promptVersions.outline,
      writerDraftPrompt: input.promptVersions.draft,
      writerChecks: CHECKS_VERSION,
      packetVersion: packet.packetVersion,
    },
    models: [...input.models],
    tokens: { input: Math.max(0, Math.round(usage.inputTokens)), output: Math.max(0, Math.round(usage.outputTokens)) },
    costUsd: Math.max(0, usage.costUsd),
    createdAt: input.now,
  };
  const checks = runChecks({ revision: candidate, packet, outline, insight: input.insight, lengthMode: input.lengthMode, config });
  const revision: ArticleRevisionDoc = { ...candidate, checks };
  const status = checks.passed ? "drafted" : "held";
  const failed = [...new Set(checks.failures.map((f) => f.id))];
  const note = checks.passed ? `checks passed (${draft.words} words)` : `held: ${failed.join(", ")} failed`;
  return { revision, status, note };
}
