import type { FailureKind } from "@/schemas/writer/article";
import { isModelError } from "./model";

export type ClassifiedFailure = { kind: FailureKind; reason: string };

const clip = (s: string, n = 380): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/**
 * Turns an error from a workflow step into the failure recorded on the article, or null when the error is unknown.
 * Null means "do not record, rethrow": a database blip or a bug must reach Inngest so the step is retried, instead of
 * being filed as a content problem. Known problems (a cap, a rate limit, output that kept failing its checks) are
 * recorded and never retried by themselves: the owner presses "Try again".
 *
 * The reason is built from error kinds and our own check messages, never from model text.
 * Errors are recognised by name, as in model.ts: the writer does not import the classes of src/lib.
 */
export function classifyFailure(err: unknown): ClassifiedFailure | null {
  if (isModelError(err)) {
    const kind = String((err as { kind?: unknown }).kind ?? "unknown").toLowerCase();
    if (/rate/.test(kind)) return { kind: "rate_limited", reason: "The provider's rate limit was hit. Wait a minute, then try again." };
    if (/budget|spend|cap|quota/.test(kind)) return { kind: "spend_cap", reason: `A spend or run limit stopped the call (${kind}). Check the monthly cap and the per-article budget.` };
    return { kind: "technical", reason: `The model call failed (${kind}).` };
  }
  if (err instanceof Error) {
    if (err.name === "OutlineInvalidError" || err.name === "DraftInvalidError") {
      const problems = (err as { problems?: unknown }).problems;
      const list = Array.isArray(problems) ? problems.filter((p): p is string => typeof p === "string").join("; ") : "";
      return { kind: "pipeline", reason: clip(`The output kept failing the code's checks after one retry: ${list || err.message}`) };
    }
    if (err.name === "DraftOrderError" || err.name === "WriterConfigError") return { kind: "pipeline", reason: clip(err.message) };
  }
  return null;
}
