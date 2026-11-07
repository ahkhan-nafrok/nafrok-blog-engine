import type { RunStatus } from "@/schemas";
import type { ModelClient, ModelError } from "@/lib/ai/types";
import { LABEL_SYSTEM_PROMPT, buildLabelInput } from "../prompts/label";
import { LabelBatch, type LabelItem } from "./schema";

export type LabelTarget = { topicId: string; keyword: string };
export type LabelUpdate = {
  topicId: string;
  intent: LabelItem["intent"];
  funnelStage: LabelItem["funnelStage"];
  angle: string;
  relevance: number;
  relevanceReason: string;
};
export type LabelOutcome = { labelled: LabelUpdate[]; failed: string[]; calls: number; errors: string[] };

/** The run must stop (and may resume later): spend cap reached or provider rate limit outlasted our retries. */
export class LabelStop extends Error {
  constructor(
    public readonly status: Extract<RunStatus, "stopped_spend_cap" | "rate_limited">,
    message: string,
  ) {
    super(message);
    this.name = "LabelStop";
  }
}

export type LabelDeps = {
  model: ModelClient;
  ceiling: { maxInputTokens: number; maxOutputTokens: number };
  audience: string;
  services: string[];
  runId: string;
};

type Attempt =
  | { kind: "ok"; byTopic: Map<string, LabelItem> }
  | { kind: "partial"; byTopic: Map<string, LabelItem> } // valid schema but ids missing or unknown
  | { kind: "invalid"; message: string }
  | { kind: "truncated" }
  | { kind: "failed"; message: string };

/** Engines may only import types from src/lib/ai (lint boundary), so the error class is recognised by its name. */
const isModelError = (e: unknown): e is ModelError => e instanceof Error && e.name === "ModelError" && "kind" in e;

const cut = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

async function attempt(deps: LabelDeps, targets: LabelTarget[]): Promise<{ result: Attempt; calls: number }> {
  const keyOf = new Map(targets.map((t, i) => [`k${i + 1}`, t.topicId]));
  try {
    const r = await deps.model.call({
      stage: "e1_label",
      role: "light",
      system: LABEL_SYSTEM_PROMPT,
      input: buildLabelInput(deps.audience, deps.services, targets.map((t, i) => ({ id: `k${i + 1}`, keyword: t.keyword }))),
      schema: LabelBatch,
      schemaName: "label_batch",
      ceiling: deps.ceiling,
      runId: deps.runId,
    });
    const byTopic = new Map<string, LabelItem>();
    let clean = true;
    for (const item of r.output.items) {
      const topicId = keyOf.get(item.id);
      if (!topicId || byTopic.has(topicId)) {
        clean = false; // unknown or repeated id
        continue;
      }
      byTopic.set(topicId, item);
    }
    if (byTopic.size !== targets.length) clean = false;
    return { result: { kind: clean ? "ok" : "partial", byTopic }, calls: 1 };
  } catch (err) {
    if (!isModelError(err)) throw err;
    if (err.kind === "budget") throw new LabelStop("stopped_spend_cap", err.message);
    if (err.kind === "rate_limited") throw new LabelStop("rate_limited", err.message);
    // A call that reached the provider counted; oversize and budget refusals never did.
    const calls = err.kind === "oversize" ? 0 : 1;
    if (err.kind === "schema_invalid") return { result: { kind: "invalid", message: err.message }, calls };
    if (err.kind === "truncated") return { result: { kind: "truncated" }, calls };
    return { result: { kind: "failed", message: err.message }, calls };
  }
}

function toUpdates(targets: LabelTarget[], byTopic: Map<string, LabelItem>) {
  const labelled: LabelUpdate[] = [];
  const failed: string[] = [];
  for (const t of targets) {
    const item = byTopic.get(t.topicId);
    if (!item) {
      failed.push(t.topicId);
      continue;
    }
    labelled.push({
      topicId: t.topicId,
      intent: item.intent,
      funnelStage: item.funnelStage,
      angle: cut(item.angle, 200),
      relevance: item.relevance,
      relevanceReason: cut(item.relevanceReason, 280) + (item.flags.includes("unsure") ? " [unsure]" : ""),
    });
  }
  return { labelled, failed };
}

/**
 * Step A6 for one batch (file 03, B8): one model call; invalid or incomplete output is retried ONCE;
 * output cut off by the token ceiling splits the batch in half; whatever still fails becomes `label_failed`
 * (never guessed). Throws LabelStop when the run must stop.
 */
export async function labelBatch(deps: LabelDeps, targets: LabelTarget[], depth = 0): Promise<LabelOutcome> {
  const errors: string[] = [];
  let calls = 0;
  let first = await attempt(deps, targets);
  calls += first.calls;

  if (first.result.kind === "truncated") {
    if (targets.length > 1 && depth < 2) {
      const mid = Math.ceil(targets.length / 2);
      const a = await labelBatch(deps, targets.slice(0, mid), depth + 1);
      const b = await labelBatch(deps, targets.slice(mid), depth + 1);
      return {
        labelled: [...a.labelled, ...b.labelled],
        failed: [...a.failed, ...b.failed],
        calls: calls + a.calls + b.calls,
        errors: ["output cut off, batch split", ...a.errors, ...b.errors],
      };
    }
    return { labelled: [], failed: targets.map((t) => t.topicId), calls, errors: ["output cut off by the token ceiling"] };
  }

  if (first.result.kind === "invalid" || first.result.kind === "partial") {
    errors.push(first.result.kind === "invalid" ? first.result.message : "model returned missing or unknown ids");
    const second = await attempt(deps, targets); // the single retry
    calls += second.calls;
    first = second.result.kind === "truncated" ? { result: { kind: "failed", message: "output cut off on retry" }, calls: 0 } : second;
  }

  const r = first.result;
  if (r.kind === "ok" || r.kind === "partial") {
    const { labelled, failed } = toUpdates(targets, r.byTopic);
    if (failed.length) errors.push(`${failed.length} keyword(s) not labelled after retry`);
    return { labelled, failed, calls, errors };
  }
  errors.push(r.kind === "invalid" || r.kind === "failed" ? r.message : "labelling failed");
  return { labelled: [], failed: targets.map((t) => t.topicId), calls, errors };
}
