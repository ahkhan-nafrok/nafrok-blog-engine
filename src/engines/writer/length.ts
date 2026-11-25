import type { Intent } from "@/schemas/common";
import type { LengthMode } from "@/schemas/writer/article";
import type { WriterRules } from "@/schemas/writer/config";

export type WordRange = { min: number; target: number; max: number };

/**
 * The word range for one article: the range for the packet's search intent, scaled by the length mode chosen on the
 * Write screen (`auto` equals `standard`). Pure; the same function feeds the outline prompt and check C2.
 */
export function wordRange(rules: WriterRules, intent: Intent, mode: LengthMode = "auto"): WordRange {
  const base = rules.lengthRanges[intent];
  const factor = mode === "auto" ? rules.lengthModes.standard : rules.lengthModes[mode];
  return {
    min: Math.round(base.min * factor),
    target: Math.round(base.target * factor),
    max: Math.round(base.max * factor),
  };
}

/** How many draft calls an article of `targetWords` needs, at about `unitTargetWords` per call (at least 2: intro unit and the rest). */
export function plannedUnits(targetWords: number, unitTargetWords: number): number {
  return Math.max(2, Math.round(targetWords / unitTargetWords));
}
