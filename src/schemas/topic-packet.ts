import { z } from "zod";
import { FunnelStage, Intent, NOT_MEASURED, SiteId, TopicType } from "./common";
import { RegistryResult } from "./screening";

const SourceItem = z.object({ url: z.url(), title: z.string(), retrievedAt: z.date() });
const KeyFact = z.object({
  statement: z.string().min(1),
  sourceUrl: z.url(),
  retrievedAt: z.date(),
});

export const RiskFlag = z.enum([
  "regulatory",
  "needs_primary_source",
  "time_sensitive",
  "thin_evidence",
]);

/**
 * Topic Packet v1: the handoff to Engines 2 and 3 (file 03, B10).
 * This schema checks STRUCTURE only (Quality Gate Q1). Q2..Q12 are code checks with thresholds from config.
 */
export const TopicPacket = z.object({
  _id: z.string(),
  packetVersion: z.number().int().positive(),
  topicId: z.string(),
  siteId: SiteId,
  createdAt: z.date(),
  models: z.array(z.string()).min(1),
  ruleVersions: z.record(z.string(), z.number().int()),

  workingTitle: z.string().min(1),
  description: z.string().min(1),
  targetReader: z.string().min(1),
  searchIntent: Intent,
  funnelStage: FunnelStage,
  topicType: TopicType,
  timeSensitive: z.boolean(),
  expiresAt: z.date().optional(),

  primaryKeyword: z.string().min(1),
  secondaryKeywords: z.array(z.string().min(1)).max(8),
  relatedQuestions: z.array(z.string().min(1)),
  mustCover: z.array(z.string().min(1)),
  mustAvoid: z.array(z.string().min(1)),
  outlineGaps: z.array(z.string().min(1)),
  keyFacts: z.array(KeyFact),
  angle: z.string().min(1),
  suggestedCTA: z.string().min(1),
  sources: z.array(SourceItem),
  riskFlags: z.array(RiskFlag),

  metrics: z.object({
    volume: z.union([z.literal(NOT_MEASURED), z.string().min(1)]),
    competitionProxy: z.object({
      value: z.number().min(0).max(1),
      method: z.string(),
      label: z.literal("proxy, not measured keyword difficulty"),
    }),
  }),
  registryVerdict: RegistryResult,
});
export type TopicPacket = z.infer<typeof TopicPacket>;
