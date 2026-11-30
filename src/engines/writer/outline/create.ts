import type { ModelClient } from "@/lib/ai/types";
import type { TopicPacket } from "@/schemas/topic-packet";
import type { LengthMode } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import type { WriterConfig } from "@/lib/config/engine-2";
import { buildWriterBrief } from "../brief";
import { wordRange } from "../length";
import { addUsage, emptyUsage, type UsageSummary } from "../model";
import { buildOutlineSystem, OUTLINE_PROMPT_VERSION } from "../prompts/outline.v1";
import { parseCta } from "../contract";
import { assembleOutline, outlineProblems, type OutlineContext } from "./assemble";
import { OutlineOutput } from "./schema";

export class OutlineInvalidError extends Error {
  constructor(public readonly problems: string[]) {
    super(`The outline still has problems after a retry: ${problems.join("; ")}`);
    this.name = "OutlineInvalidError";
  }
}

export type CreateOutlineInput = {
  packet: TopicPacket;
  topicId: string;
  insight?: string | undefined;
  lengthMode: LengthMode;
};

export type CreateOutlineResult = {
  outline: Outline;
  usage: UsageSummary;
  notes: string[];
  promptVersion: number;
  attempts: number;
};

/**
 * Engine 2, stage 1: one model call (a second only if the first outline fails the code's checks) that returns the plan.
 * Model failures (budget, rate limit, provider, truncated) propagate as ModelError for the workflow to classify.
 */
export async function createOutline(deps: { client: ModelClient; config: WriterConfig }, input: CreateOutlineInput): Promise<CreateOutlineResult> {
  const { config } = deps;
  const { packet } = input;
  const range = wordRange(config.rules, packet.searchIntent, input.lengthMode);
  const ctx: OutlineContext = {
    mustCoverCount: packet.mustCover.length,
    range,
    rules: config.rules.outline,
    unitTargetWords: config.limits.draft.unitTargetWords,
  };
  const { brief, notes: briefNotes } = buildWriterBrief(packet, { stage: "outline", insight: input.insight });
  const cta = parseCta(packet.suggestedCTA);
  const system = buildOutlineSystem(config.pack);
  const effort = config.limits.reasoningEffort.e2_outline;

  const usage = emptyUsage();
  const notes = [...briefNotes];
  let previous: string[] | undefined;
  const maxAttempts = 1 + config.limits.draft.invalidOutputRetries;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const trusted = {
      wordTarget: range.target,
      wordRange: [range.min, range.max],
      sectionCount: [config.rules.outline.minSections, config.rules.outline.maxSections],
      sectionWords: [config.rules.outline.sectionWordsMin, config.rules.outline.sectionWordsMax],
      callToAction: cta ? { service: cta.serviceName } : undefined,
      ...(previous ? { previousProblems: previous } : {}),
    };
    const res = await deps.client.call({
      stage: "e2_outline",
      role: "writer",
      system,
      input: { trusted, ...(brief.author ? { author: brief.author } : {}), untrusted: brief.untrusted },
      schema: OutlineOutput,
      schemaName: "article_outline",
      ceiling: config.limits.modelCalls.e2_outline,
      runId: `article-${input.topicId}`,
      topicId: input.topicId,
      ...(effort !== "default" ? { reasoningEffort: effort } : {}),
    });
    addUsage(usage, res.usage);
    const { outline, notes: assembleNotes } = assembleOutline(res.output, ctx);
    const problems = outlineProblems(outline, ctx, config.limits);
    if (problems.length === 0) {
      return { outline, usage, notes: [...notes, ...assembleNotes], promptVersion: OUTLINE_PROMPT_VERSION, attempts: attempt };
    }
    if (attempt === maxAttempts) throw new OutlineInvalidError(problems);
    previous = problems;
    notes.push(`attempt ${attempt} had problems: ${problems.join("; ")}`);
  }
  throw new OutlineInvalidError(["no outline was produced"]);
}
