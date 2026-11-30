import type { z } from "zod";
import type { UsageStage } from "@/schemas";

/** Engines name a ROLE; the deployment name behind it lives only in env (MODEL_LIGHT, MODEL_WRITER). */
export type ModelRole = "light" | "writer";

export type ModelErrorKind =
  | "oversize" // prompt larger than the stage ceiling; nothing was sent
  | "budget" // monthly spend cap or run budget stopped the call; nothing was sent
  | "rate_limited" // 429 that outlasted our retries, or Retry-After longer than we will wait
  | "provider_error" // other provider or network failure
  | "schema_invalid" // output was not JSON or failed the Zod schema (money was spent)
  | "truncated"; // output hit the token ceiling (money was spent)

export class ModelError extends Error {
  constructor(
    public readonly kind: ModelErrorKind,
    message: string,
    public readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

/** How much the model may "think" before answering. Optional everywhere; leaving it out keeps the provider default. */
export type ReasoningEffort = "minimal" | "low" | "medium" | "high";

export type TransportRequest = {
  deployment: string;
  system: string;
  user: string;
  jsonSchema: Record<string, unknown>;
  schemaName: string;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Sent as `reasoning_effort` when set. A deployment that rejects it is remembered and called without it. */
  reasoningEffort?: ReasoningEffort;
};

export type TransportResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  finishReason: string | null;
};

/** A provider failure. `transient` means one more attempt may succeed (429, 5xx, network, timeout). */
export class TransportError extends Error {
  constructor(
    message: string,
    public readonly transient: boolean,
    public readonly status: number | null = null,
    public readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "TransportError";
  }
}

/** The only thing that talks to a vendor. Implementations: AzureTransport, FakeTransport. */
export interface ModelTransport {
  complete(req: TransportRequest): Promise<TransportResult>;
}

export type ModelCall<T> = {
  stage: UsageStage;
  role: ModelRole;
  /** Fixed rules for the stage. Keep it identical between calls so prompt caching can apply. */
  system: string;
  /** This blog's or batch's data only. Objects are sent as JSON. Untrusted text must already be delimited by the caller. */
  input: string | Record<string, unknown> | unknown[];
  schema: z.ZodType<T>;
  /** Letters, digits, underscore. Names the schema for the provider. */
  schemaName: string;
  /** From limits.json (modelCalls.*). */
  ceiling: { maxInputTokens: number; maxOutputTokens: number };
  runId?: string;
  topicId?: string;
  /** Optional. Engine 1 never sets it, so its calls are unchanged. */
  reasoningEffort?: ReasoningEffort;
};

export type ModelCallResult<T> = {
  output: T;
  usage: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    /** Estimated from config prices; provisional until pricing.verified is true. */
    costUsd: number;
    durationMs: number;
    attempts: number;
  };
};

export interface ModelClient {
  call<T>(call: ModelCall<T>): Promise<ModelCallResult<T>>;
}

