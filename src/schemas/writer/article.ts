import { z } from "zod";
import { SiteId } from "../common";
import { Outline } from "./outline";

/**
 * Engine 2 data model (file 04, section 8). Engine 2 owns `articles` and `articleRevisions`.
 * Imported by direct path ("@/schemas/writer/article"), never through the schemas barrel, so Engine 1 never sees it.
 * An article ends Engine 2 as `drafted` or `held`; every status after that belongs to Engines 3 and 4.
 */
export const ArticleStatus = z.enum(["requested", "writing", "drafted", "held", "failed"]);
export type ArticleStatus = z.infer<typeof ArticleStatus>;

/** Where the word target comes from. `auto` derives it from the packet's search intent (config/engine-2/rules.json). */
export const LengthMode = z.enum(["auto", "short", "standard", "long"]);
export type LengthMode = z.infer<typeof LengthMode>;

export const INSIGHT_MAX_CHARS = 600;

export const ArticleStatusChange = z.object({
  from: ArticleStatus.nullable(),
  to: ArticleStatus,
  at: z.date(),
  by: z.enum(["system", "admin"]),
  note: z.string().max(400).optional(),
});
export type ArticleStatusChange = z.infer<typeof ArticleStatusChange>;

export const FailureKind = z.enum(["technical", "spend_cap", "rate_limited", "topic_changed", "packet_invalid", "pipeline"]);
export type FailureKind = z.infer<typeof FailureKind>;

export const ArticleFailure = z.object({
  kind: FailureKind,
  step: z.string().max(60),
  /** Non-secret message. Never model text. */
  reason: z.string().max(400),
  at: z.date(),
});
export type ArticleFailure = z.infer<typeof ArticleFailure>;

/** One drafted unit, kept on the article while it is being written so a retry resumes instead of paying twice. */
export const DraftUnitDoc = z.object({
  unit: z.number().int().min(1).max(8),
  markdown: z.string().min(1),
  /** One line, passed to the later units as continuity. */
  summary: z.string().max(300),
  claimsToVerify: z.array(z.string()),
  /** Packet key-fact numbers (1-based) the model says it used. Code maps them to URLs. */
  factsUsed: z.array(z.number().int().min(1)),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
});
export type DraftUnitDoc = z.infer<typeof DraftUnitDoc>;

export const ArticleProgress = z.object({
  step: z.string().max(40),
  done: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type ArticleProgress = z.infer<typeof ArticleProgress>;

/** One document per topic in v1 (unique on siteId + topicId). */
export const ArticleDoc = z.object({
  _id: z.string().regex(/^art_[0-9a-f-]{36}$/),
  siteId: SiteId,
  topicId: z.string().min(1),
  /** Copied from the topic so the Articles list needs no join. */
  displayKeyword: z.string().min(1),
  /** The packet version this article was written from. */
  packetVersion: z.number().int().positive(),
  status: ArticleStatus,
  /** The author's own experience, typed on the Write screen. The one place real substance enters. */
  insight: z.string().max(INSIGHT_MAX_CHARS).optional(),
  lengthMode: LengthMode.default("auto"),
  outline: Outline.optional(),
  draftUnits: z.array(DraftUnitDoc).default([]),
  progress: ArticleProgress.optional(),
  /** 0 = no revision yet. */
  currentRevision: z.number().int().min(0),
  failure: ArticleFailure.optional(),
  statusHistory: z.array(ArticleStatusChange).default([]),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type ArticleDoc = z.infer<typeof ArticleDoc>;

export const CHECK_IDS = ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C9", "C10", "C11"] as const;
export const CheckId = z.enum(CHECK_IDS);
export type CheckId = z.infer<typeof CheckId>;

export const CheckFailure = z.object({ id: CheckId, message: z.string().max(400) });
export type CheckFailure = z.infer<typeof CheckFailure>;

export const ArticleChecks = z.object({
  /** Version of the check rules that produced this result (config/engine-2/rules.json). */
  version: z.number().int().positive(),
  passed: z.boolean(),
  failures: z.array(CheckFailure),
  /** Things worth a human look that do not fail the article (for example mustAvoid reminders). */
  notes: z.array(z.string().max(400)),
});
export type ArticleChecks = z.infer<typeof ArticleChecks>;

export const RevisionSource = z.enum(["engine2", "human"]);
export type RevisionSource = z.infer<typeof RevisionSource>;

/** Immutable. Every generated version and every human edit is a new row, never an update. */
export const ArticleRevisionDoc = z.object({
  _id: z.string().regex(/^arv_art_[0-9a-f-]{36}_[0-9]+$/),
  articleId: z.string().regex(/^art_[0-9a-f-]{36}$/),
  topicId: z.string().min(1),
  siteId: SiteId,
  revision: z.number().int().positive(),
  source: RevisionSource,
  /** For a human revision: the revision it was edited from. */
  basedOn: z.number().int().positive().optional(),
  title: z.string().min(1).max(160),
  summary: z.string().min(1).max(600),
  bodyMarkdown: z.string().min(1),
  /** URLs resolved by code from key-fact numbers. The model never writes URLs. */
  sourcesUsed: z.array(z.object({ url: z.url(), title: z.string().optional() })),
  claimsToVerify: z.array(z.string()),
  unresolvedQuestions: z.array(z.string()),
  wordCount: z.number().int().min(0),
  /** The call-to-action sentence that ended up in the article. */
  ctaUsed: z.string(),
  checks: ArticleChecks,
  ruleVersions: z.record(z.string(), z.number().int()),
  /** Deployment names that wrote this revision (empty for a human edit). */
  models: z.array(z.string()),
  tokens: z.object({ input: z.number().int().min(0), output: z.number().int().min(0) }),
  costUsd: z.number().min(0),
  createdAt: z.date(),
});
export type ArticleRevisionDoc = z.infer<typeof ArticleRevisionDoc>;

export const revisionId = (articleId: string, revision: number): string => `arv_${articleId}_${revision}`;
