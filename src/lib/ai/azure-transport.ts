import OpenAI from "openai";
import { parseRetryAfterMs } from "@/lib/ratelimit/backoff";
import {
  TransportError,
  type ModelTransport,
  type ReasoningEffort,
  type TransportRequest,
  type TransportResult,
} from "./types";

type ChatBody = Record<string, unknown>;
type ChatOptions = { timeout?: number };
export type ChatCreate = (
  body: ChatBody,
  options?: ChatOptions,
) => Promise<{
  choices: { message?: { content?: string | null } | null; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number | null; completion_tokens?: number | null } | null;
}>;

type Mode = "json_schema" | "json_object";

/**
 * `openai` SDK on the Azure v1 endpoint (decision D1). Tries strict `json_schema` first; if a deployment
 * rejects it with a 400 about the response format, it switches that deployment to `json_object` and
 * puts the schema in the prompt. Our own Zod check runs either way (see AzureModelClient).
 * No `temperature` is sent: reasoning-style deployments reject it.
 */
export class AzureTransport implements ModelTransport {
  private readonly mode = new Map<string, Mode>();
  /** Deployments that rejected `reasoning_effort`: they are called without it from then on. */
  private readonly noReasoning = new Set<string>();

  constructor(
    private readonly create: ChatCreate,
    private readonly onFallback: (deployment: string, reason: string) => void = () => undefined,
  ) {}

  async complete(req: TransportRequest): Promise<TransportResult> {
    let effort = this.noReasoning.has(req.deployment) ? undefined : req.reasoningEffort;
    let mode = this.mode.get(req.deployment) ?? "json_schema";
    // At most two fallbacks (drop reasoning_effort, switch to json_object), then the third attempt is final.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.send(req, mode, effort);
      } catch (err) {
        if (effort && isReasoningRejection(err)) {
          this.noReasoning.add(req.deployment);
          this.onFallback(req.deployment, "reasoning_effort rejected; calling without it");
          effort = undefined;
          continue;
        }
        if (mode === "json_schema" && isResponseFormatRejection(err)) {
          this.mode.set(req.deployment, "json_object");
          this.onFallback(req.deployment, err instanceof Error ? err.message.slice(0, 200) : "response_format rejected");
          mode = "json_object";
          continue;
        }
        throw toTransportError(err);
      }
    }
    throw new TransportError("Model request failed after fallbacks", false);
  }

  private async send(req: TransportRequest, mode: Mode, effort?: ReasoningEffort): Promise<TransportResult> {
    const system =
      mode === "json_object"
        ? `${req.system}\n\nReturn JSON only, matching this JSON Schema exactly:\n${JSON.stringify(req.jsonSchema)}`
        : req.system;
    const responseFormat =
      mode === "json_schema"
        ? { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema: req.jsonSchema } }
        : { type: "json_object" };
    let res;
    try {
      res = await this.create(
        {
          model: req.deployment,
          messages: [
            { role: "system", content: system },
            { role: "user", content: req.user },
          ],
          response_format: responseFormat,
          max_completion_tokens: req.maxOutputTokens,
          ...(effort ? { reasoning_effort: effort } : {}),
        },
        { timeout: req.timeoutMs },
      );
    } catch (err) {
      if (effort && isReasoningRejection(err)) throw err;
      if (mode === "json_schema" && isResponseFormatRejection(err)) throw err;
      throw toTransportError(err);
    }
    const choice = res.choices[0];
    return {
      text: choice?.message?.content ?? "",
      inputTokens: res.usage?.prompt_tokens ?? 0,
      outputTokens: res.usage?.completion_tokens ?? 0,
      finishReason: choice?.finish_reason ?? null,
    };
  }
}

function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : null;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "unknown error";
}

function isResponseFormatRejection(err: unknown): boolean {
  return statusOf(err) === 400 && /response_format|json_schema|\bschema\b|strict/i.test(messageOf(err));
}

function isReasoningRejection(err: unknown): boolean {
  return statusOf(err) === 400 && /reasoning/i.test(messageOf(err)) && /unsupported|not supported|invalid|unknown|unrecognized/i.test(messageOf(err));
}

function retryAfterOf(err: unknown): number | null {
  const headers = (err as { headers?: unknown } | null)?.headers;
  const get = (name: string): string | null => {
    if (!headers) return null;
    if (typeof (headers as { get?: unknown }).get === "function") {
      return (headers as { get(n: string): string | null }).get(name);
    }
    const v = (headers as Record<string, unknown>)[name];
    return typeof v === "string" ? v : null;
  };
  const ms = get("retry-after-ms");
  if (ms && /^\d+$/.test(ms)) return Number(ms);
  return parseRetryAfterMs(get("retry-after"));
}

export function toTransportError(err: unknown): TransportError {
  if (err instanceof TransportError) return err;
  const status = statusOf(err);
  const msg = messageOf(err).slice(0, 300);
  if (status !== null) {
    const transient = status === 429 || status === 408 || status === 409 || status >= 500;
    return new TransportError(`Azure HTTP ${status}: ${msg}`, transient, status, retryAfterOf(err));
  }
  const name = (err as { name?: string } | null)?.name ?? "";
  const code = (err as { code?: string } | null)?.code ?? "";
  const network = /Connection|Timeout|Abort|Fetch/i.test(name) || /ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/.test(code);
  return new TransportError(`Model request failed (${name || code || "unknown"})`, network);
}

/** Real client. SDK-level retries are off: all retrying happens in AzureModelClient where it is counted and capped. */
export function createAzureTransport(opts: {
  endpoint: string;
  apiKey: string;
  onFallback?: (deployment: string, reason: string) => void;
}): AzureTransport {
  const sdk = new OpenAI({ apiKey: opts.apiKey, baseURL: opts.endpoint, maxRetries: 0 });
  const create: ChatCreate = (body, options) =>
    sdk.chat.completions.create(body as never, options) as unknown as ReturnType<ChatCreate>;
  return new AzureTransport(create, opts.onFallback);
}

