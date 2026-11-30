import { z } from "zod";
import { newId } from "@/lib/ids";
import { Mutex } from "@/lib/ratelimit/mutex";
import { backoffDelayMs, remainingGapMs } from "@/lib/ratelimit/backoff";
import type { SpendMeter } from "@/lib/spend/meter";
import type { UsageStore } from "@/lib/spend/types";
import type { PricingConfig } from "@/schemas/config";
import type { UsageLogDoc } from "@/schemas/usage-log";
import { costUsd, estimateTokens } from "./tokens";
import {
  ModelError,
  TransportError,
  type ModelCall,
  type ModelCallResult,
  type ModelClient,
  type ModelRole,
  type ModelTransport,
} from "./types";

export type ModelClientDeps = {
  transport: ModelTransport;
  usage: UsageStore;
  spend: SpendMeter;
  siteId: string;
  /** Deployment names from env: { light: MODEL_LIGHT, writer: MODEL_WRITER }. */
  deployments: Record<ModelRole, string>;
  pricing: PricingConfig;
  retries: { maxAttempts: number; baseDelayMs: number; maxDelayMs: number };
  minGapSeconds: number;
  runBudget: { maxModelCalls: number; maxCostUsd: number };
  timeoutMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  makeId?: () => string;
};

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * The only way engines reach a model (file 03, M2). Order per call:
 * size check -> run budget -> spend cap -> minimum gap -> provider (bounded retries) -> validate -> usage log.
 * One call at a time per process (Mutex); Inngest concurrency 1 covers other processes.
 * A usage row is written for every attempt that reached the provider, so the spend cap sees real cost.
 */
export class AzureModelClient implements ModelClient {
  private readonly mutex = new Mutex();
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly makeId: () => string;

  constructor(private readonly deps: ModelClientDeps) {
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = deps.random ?? Math.random;
    this.makeId = deps.makeId ?? (() => newId("use"));
  }

  call<T>(call: ModelCall<T>): Promise<ModelCallResult<T>> {
    return this.mutex.run(() => this.callInner(call));
  }

  private async callInner<T>(call: ModelCall<T>): Promise<ModelCallResult<T>> {
    const { deps } = this;
    const model = deps.deployments[call.role];
    const price = deps.pricing[call.role];
    const user = typeof call.input === "string" ? call.input : JSON.stringify(call.input);
    const jsonSchema = { ...(z.toJSONSchema(call.schema) as Record<string, unknown>) };
    delete jsonSchema.$schema;

    // 1. Size check: refuse instead of sending.
    const estIn =
      estimateTokens(call.system) + estimateTokens(user) + estimateTokens(JSON.stringify(jsonSchema));
    if (estIn > call.ceiling.maxInputTokens) {
      await this.log(call, model, "refused_oversize", 0, 0, 0, 0);
      throw new ModelError(
        "oversize",
        `Prompt is about ${estIn} tokens; ceiling for ${call.stage} is ${call.ceiling.maxInputTokens}. Nothing was sent.`,
      );
    }
    const worstCaseUsd = costUsd(estIn, call.ceiling.maxOutputTokens, price);

    // 2. Run budget.
    if (call.runId) {
      const totals = await deps.usage.runTotals(call.runId);
      if (totals.calls >= deps.runBudget.maxModelCalls) {
        throw new ModelError("budget", `Run budget reached: ${totals.calls}/${deps.runBudget.maxModelCalls} model calls.`);
      }
      if (totals.costUsd + worstCaseUsd > deps.runBudget.maxCostUsd) {
        throw new ModelError(
          "budget",
          `Run budget reached: $${totals.costUsd.toFixed(4)} used, limit $${deps.runBudget.maxCostUsd}.`,
        );
      }
    }

    // 3. Monthly spend cap.
    await this.assertSpend(worstCaseUsd);

    // 4. Minimum gap between calls (bounded by minGapSeconds, so it fits inside one workflow step).
    const wait = remainingGapMs(await deps.usage.lastCallAt(), this.now(), deps.minGapSeconds);
    if (wait > 0) await this.sleep(wait);

    // 5. Provider call with bounded retries.
    const { maxAttempts, baseDelayMs, maxDelayMs } = deps.retries;
    for (let attempt = 1; ; attempt++) {
      const startedAt = this.now();
      try {
        const res = await deps.transport.complete({
          deployment: model,
          system: call.system,
          user,
          jsonSchema,
          schemaName: call.schemaName,
          maxOutputTokens: call.ceiling.maxOutputTokens,
          timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          ...(call.reasoningEffort ? { reasoningEffort: call.reasoningEffort } : {}),
        });
        const durationMs = this.now().getTime() - startedAt.getTime();
        const cost = costUsd(res.inputTokens, res.outputTokens, price);

        if (res.finishReason === "length") {
          await this.log(call, model, "schema_invalid", res.inputTokens, res.outputTokens, cost, durationMs);
          throw new ModelError(
            "truncated",
            `Output hit the ${call.ceiling.maxOutputTokens} token ceiling for ${call.stage}.`,
          );
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(res.text);
        } catch {
          await this.log(call, model, "schema_invalid", res.inputTokens, res.outputTokens, cost, durationMs);
          throw new ModelError("schema_invalid", "Model output was not valid JSON.");
        }
        const checked = call.schema.safeParse(parsed);
        if (!checked.success) {
          await this.log(call, model, "schema_invalid", res.inputTokens, res.outputTokens, cost, durationMs);
          // Paths and rule names only: never echo model text into errors or logs.
          const issues = checked.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`);
          throw new ModelError("schema_invalid", `Model output failed validation: ${issues.slice(0, 5).join("; ")}`);
        }
        await this.log(call, model, "ok", res.inputTokens, res.outputTokens, cost, durationMs);
        return {
          output: checked.data,
          usage: {
            model,
            inputTokens: res.inputTokens,
            outputTokens: res.outputTokens,
            costUsd: cost,
            durationMs,
            attempts: attempt,
          },
        };
      } catch (err) {
        if (err instanceof ModelError) throw err;
        const durationMs = this.now().getTime() - startedAt.getTime();
        const te = err instanceof TransportError ? err : null;
        const is429 = te?.status === 429;
        await this.log(call, model, is429 ? "rate_limited" : "error", 0, 0, 0, durationMs);

        const kind = is429 ? "rate_limited" : "provider_error";
        const message = te ? te.message : "Unexpected error from the model transport.";
        if (!te || !te.transient) throw new ModelError("provider_error", message);
        if (attempt >= maxAttempts) throw new ModelError(kind, `${message} (gave up after ${attempt} attempts)`, te.retryAfterMs);
        // A Retry-After longer than we are willing to wait means: stop now and let the run resume later.
        if (te.retryAfterMs !== null && te.retryAfterMs > maxDelayMs) {
          throw new ModelError("rate_limited", `${message} (Retry-After ${te.retryAfterMs} ms)`, te.retryAfterMs);
        }
        await this.sleep(te.retryAfterMs ?? backoffDelayMs(attempt, baseDelayMs, maxDelayMs, this.random));
        await this.assertSpend(worstCaseUsd);
      }
    }
  }

  private async assertSpend(worstCaseUsd: number): Promise<void> {
    const check = await this.deps.spend.checkCall(worstCaseUsd);
    if (!check.ok) throw new ModelError("budget", check.status.reason);
  }

  private async log(
    call: ModelCall<unknown>,
    model: string,
    status: UsageLogDoc["status"],
    inputTokens: number,
    outputTokens: number,
    estimatedCostUsd: number,
    durationMs: number,
  ): Promise<void> {
    const doc: UsageLogDoc = {
      _id: this.makeId(),
      siteId: this.deps.siteId,
      stage: call.stage,
      model,
      inputTokens,
      outputTokens,
      estimatedCostUsd,
      durationMs: Math.max(0, durationMs),
      status,
      ...(call.runId ? { runId: call.runId } : {}),
      ...(call.topicId ? { topicId: call.topicId } : {}),
      createdAt: this.now(),
    };
    try {
      await this.deps.usage.insert(doc);
    } catch {
      // Fail closed: spend that cannot be recorded would silently bypass the cap.
      throw new ModelError("provider_error", "Could not write the usage log; stopping so spend stays accurate.");
    }
  }
}

