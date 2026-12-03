import type { ModelClient } from "@/lib/ai/types";
import type { TopicPacket } from "@/schemas/topic-packet";
import type { DraftUnitDoc } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import { unitsOf } from "@/schemas/writer/outline";
import type { WriterConfig } from "@/lib/config/engine-2";
import { buildWriterBrief } from "../brief";
import { parseCta } from "../contract";
import { addUsage, emptyUsage, isModelError, type UsageSummary } from "../model";
import { buildDraftSystem, DRAFT_PROMPT_VERSION } from "../prompts/draft.v1";
import { countBrandMentions, countWords, tailWords } from "../text";
import { DraftOutput } from "./schema";
import { validateUnit, type UnitSpec } from "./validate";

export class DraftInvalidError extends Error {
  constructor(
    public readonly unit: number,
    public readonly problems: string[],
  ) {
    super(`Unit ${unit} still has problems after a retry: ${problems.join("; ")}`);
    this.name = "DraftInvalidError";
  }
}

/** A programming or data error: the caller asked for a unit out of order, or for one the outline does not have. */
export class DraftOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftOrderError";
  }
}

export type DraftUnitInput = {
  packet: TopicPacket;
  topicId: string;
  insight?: string | undefined;
  outline: Outline;
  /** 1-based unit to write now. */
  unit: number;
  /** Units 1..unit-1 exactly, as stored. */
  previous: DraftUnitDoc[];
};

export type DraftUnitResult = {
  doc: DraftUnitDoc;
  usage: UsageSummary;
  notes: string[];
  promptVersion: number;
  attempts: number;
};

/**
 * Engine 2, stage 2: writes ONE unit (a few sections) in one model call, validates it, and returns the stored shape.
 * Redo rules: output that fails our checks (or the schema) is redone once with the problem list; a cut-off output is redone
 * once asking for a tighter version. Anything else (budget, rate limit, provider) propagates as ModelError.
 * The caller saves the result before calling for the next unit, so a crash never pays for a unit twice.
 */
export async function draftUnit(deps: { client: ModelClient; config: WriterConfig }, input: DraftUnitInput): Promise<DraftUnitResult> {
  const { config } = deps;
  const { outline, unit, previous } = input;
  const units = unitsOf(outline);
  const current = units.find((u) => u.unit === unit);
  if (!current) throw new DraftOrderError(`The outline has no unit ${unit}`);
  if (previous.length !== unit - 1 || previous.some((p, i) => p.unit !== i + 1)) {
    throw new DraftOrderError(`Unit ${unit} needs stored units 1 to ${unit - 1} in order (got ${previous.map((p) => p.unit).join(", ") || "none"})`);
  }

  const cta = parseCta(input.packet.suggestedCTA);
  const hasCta = current.sections.some((s) => s.kind === "cta");
  const hasFaq = current.sections.some((s) => s.kind === "faq");
  if (hasCta && !cta) throw new DraftOrderError("The packet's call to action cannot be read");

  const { brief, notes: briefNotes } = buildWriterBrief(input.packet, { stage: "draft", insight: input.insight });
  const factCount = brief.untrusted.keyFacts?.length ?? 0;
  const coveredHere = new Set(current.sections.flatMap((s) => s.covers));
  // Only what this unit needs: its own scope items. The outline already used the related questions and ideas.
  const untrusted = {
    primaryKeyword: brief.untrusted.primaryKeyword,
    secondaryKeywords: brief.untrusted.secondaryKeywords,
    targetReader: brief.untrusted.targetReader,
    angle: brief.untrusted.angle,
    searchIntent: brief.untrusted.searchIntent,
    riskFlags: brief.untrusted.riskFlags,
    mustCover: brief.untrusted.mustCover.filter((_, i) => coveredHere.has(i)),
    mustAvoid: brief.untrusted.mustAvoid,
    keyFacts: brief.untrusted.keyFacts ?? [],
    suggestedCtaSentence: hasCta && cta ? cta.text : undefined,
    // The questions go only to the call that writes the FAQ section.
    ...(hasFaq ? { relatedQuestions: brief.untrusted.relatedQuestions } : {}),
  };

  const brandUsed = previous.reduce((a, p) => a + countBrandMentions(p.markdown), 0);
  const spec: UnitSpec = {
    unit,
    sections: current.sections,
    factCount,
    brandLeft: Math.max(0, config.rules.checks.brandMentionsMax - brandUsed),
    ...(hasCta && cta ? { cta: { serviceName: cta.serviceName, url: cta.url } } : {}),
  };

  const system = buildDraftSystem(config.pack);
  const effort = config.limits.reasoningEffort.e2_draft;
  const lastText = previous.at(-1)?.markdown ?? "";
  const plannedSoFar = units.filter((u) => u.unit < unit).flatMap((u) => u.sections).reduce((a, s) => a + s.targetWords, 0);
  const wordsSoFar = previous.reduce((a, p) => a + countWords(p.markdown), 0);

  const base = {
    unit,
    ofUnits: units.length,
    title: outline.title,
    brandMentionsLeft: spec.brandLeft,
    ...(plannedSoFar > 0 ? { articleSoFar: { words: wordsSoFar, planned: plannedSoFar } } : {}),
    ...(hasCta && cta ? { callToAction: { service: cta.serviceName } } : {}),
    outline: outline.sections.map((s) => ({ id: s.id, heading: s.heading || "(opening)", kind: s.kind, unit: s.unit })),
    sections: current.sections.map((s) => ({ id: s.id, heading: s.heading || "(opening, no heading)", kind: s.kind, purpose: s.purpose, targetWords: s.targetWords })),
  };
  const continuity = previous.length
    ? { earlierSummaries: previous.map((p) => ({ unit: p.unit, summary: p.summary })), lastWords: tailWords(lastText, config.limits.draft.continuityTailWords) }
    : undefined;

  const usage = emptyUsage();
  const notes = [...briefNotes];
  let invalidLeft = config.limits.draft.invalidOutputRetries;
  let truncLeft = config.limits.draft.truncationRetries;
  let problems: string[] | undefined;
  let beShorter = false;
  let attempts = 0;

  for (;;) {
    attempts++;
    let res;
    try {
      res = await deps.client.call({
        stage: "e2_draft",
        role: "writer",
        system,
        input: {
          trusted: { ...base, ...(problems ? { previousProblems: problems } : {}), ...(beShorter ? { beShorter: true } : {}) },
          ...(brief.author ? { author: brief.author } : {}),
          ...(continuity ? { continuity } : {}),
          untrusted,
        },
        schema: DraftOutput,
        schemaName: "article_unit",
        ceiling: config.limits.modelCalls.e2_draft,
        runId: `article-${input.topicId}`,
        topicId: input.topicId,
        ...(effort !== "default" ? { reasoningEffort: effort } : {}),
      });
    } catch (err) {
      if (isModelError(err) && err.kind === "truncated" && truncLeft > 0) {
        truncLeft--;
        beShorter = true;
        notes.push(`attempt ${attempts} was cut off; asked for a tighter version`);
        continue;
      }
      if (isModelError(err) && err.kind === "schema_invalid" && invalidLeft > 0) {
        invalidLeft--;
        problems = ["return valid JSON in exactly the requested shape"];
        notes.push(`attempt ${attempts} was not valid JSON`);
        continue;
      }
      throw err;
    }
    addUsage(usage, res.usage);
    const v = validateUnit(res.output, spec, config.rules);
    if (v.problems.length === 0) {
      const doc: DraftUnitDoc = {
        unit,
        markdown: v.markdown,
        summary: v.summary,
        claimsToVerify: v.claimsToVerify,
        factsUsed: v.factsUsed,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        costUsd: usage.costUsd,
      };
      return { doc, usage, notes: [...notes, ...v.notes], promptVersion: DRAFT_PROMPT_VERSION, attempts };
    }
    if (invalidLeft <= 0) throw new DraftInvalidError(unit, v.problems);
    invalidLeft--;
    problems = v.problems;
    notes.push(`attempt ${attempts} had problems: ${v.problems.join("; ")}`);
  }
}

