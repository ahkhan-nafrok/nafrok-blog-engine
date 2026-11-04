import { z } from "zod";
import {
  Evidence,
  FunnelStage,
  Intent,
  SiteId,
  SourceRef,
  StatusChange,
  TopicStatus,
  TopicType,
} from "./common";
import { RegistryResult } from "./screening";

export const ScoreFactor = z.object({
  factor: z.enum([
    "relevance",
    "intentFit",
    "evidenceStrength",
    "competitionProxy",
    "businessValue",
  ]),
  weight: z.number().min(0).max(100),
  value: z.number().min(0).max(1),
  points: z.number().min(0).max(100),
});

/** One document per distinct topic. This collection IS the Topic Registry. */
export const TopicDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  displayKeyword: z.string().min(1),
  normKey: z.string().min(1),
  slug: z.string().optional(),
  clusterKey: z.string().optional(),

  type: TopicType,
  intent: Intent.optional(),
  funnelStage: FunnelStage.optional(),
  angle: z.string().optional(),

  sources: z.array(SourceRef).min(1),
  evidence: z.array(Evidence).default([]),

  relevance: z.number().int().min(1).max(5).optional(),
  relevanceReason: z.string().optional(),
  allowTermMatch: z.boolean().optional(),
  competitionProxy: z
    .object({
      value: z.number().min(0).max(1),
      method: z.string(),
      heavyDomainCount: z.number().int().min(0),
    })
    .optional(),

  score: z.number().min(0).max(100).optional(),
  scoreBreakdown: z.array(ScoreFactor).default([]),
  scoreReasons: z.array(z.string()).default([]),

  verdict: RegistryResult.optional(),
  status: TopicStatus,
  statusHistory: z.array(StatusChange).default([]),

  timeSensitive: z.boolean().default(false),
  expiresAt: z.date().optional(),
  needsPrimarySource: z.boolean().default(false),

  researchRunId: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type TopicDoc = z.infer<typeof TopicDoc>;
