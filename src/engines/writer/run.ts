import type { ModelClient } from "@/lib/ai/types";
import type { WriterConfig } from "@/lib/config/engine-2";
import { TopicPacket } from "@/schemas/topic-packet";
import type { ArticleDoc, FailureKind } from "@/schemas/writer/article";
import { unitsOf } from "@/schemas/writer/outline";
import { buildRevision } from "./checks/revision";
import { packetProblems } from "./contract";
import { draftUnit } from "./draft/create";
import { classifyFailure } from "./failure";
import { createOutline } from "./outline/create";
import { DRAFT_PROMPT_VERSION } from "./prompts/draft.v1";
import { OUTLINE_PROMPT_VERSION } from "./prompts/outline.v1";
import type { ArticleStore, PacketSource } from "./ports";

/**
 * Engine 2, the pipeline for ONE article (file 04, section 7): start, outline, unit-1..N, finish.
 * Plain TypeScript. The Inngest function is a thin wrapper that supplies `step` and a deps factory.
 *
 * Rules this file keeps:
 * - The database is the truth. Every step rebuilds its deps and reloads the article and the packet; nothing but small
 *   plain-JSON results moves between steps.
 * - Every state change is conditional (`"applied" | "stale"`), so a repeated event or a late step changes nothing.
 * - A known problem (cap, rate limit, bad output, topic moved) is recorded on the article as `failed` and the function
 *   ends normally: nothing retries by itself, the owner presses "Try again". An unknown error is rethrown, so Inngest
 *   retries the step (database blips). Content-quality failures never loop.
 * - One model call per step, so a step always fits the host's time limit (limits.json checks this on load).
 */

export type WriterRunDeps = {
  store: ArticleStore;
  source: PacketSource;
  client: ModelClient;
  config: WriterConfig;
  /** Totals of every model call logged for this article (the shared usage log). */
  usage: { runUsage(runId: string): Promise<{ calls: number; inputTokens: number; outputTokens: number; costUsd: number }> };
  /** Deployment names that write articles. */
  models: string[];
  now: () => Date;
};
export type WriterDepsFactory = () => Promise<WriterRunDeps>;
export type WriterStepApi = { run<T>(name: string, fn: () => Promise<T>): Promise<T> };

export type WriteOutcome =
  | { outcome: "skipped"; reason: string }
  | { outcome: "failed"; kind: FailureKind; reason: string }
  | { outcome: "drafted" | "held"; articleId: string; revision: number; words: number; failed: string[] };

type Stop = { stop: true; outcome: WriteOutcome };
type Go<T> = { stop: false; value: T };

const stopped = (reason: string): Stop => ({ stop: true, outcome: { outcome: "skipped", reason } });

/** Marks the article failed (conditional) and returns the stop result. */
async function failArticle(deps: WriterRunDeps, articleId: string, step: string, kind: FailureKind, reason: string): Promise<Stop> {
  await deps.store.fail(articleId, { kind, step: step.slice(0, 60), reason: reason.slice(0, 400), at: deps.now() });
  return { stop: true, outcome: { outcome: "failed", kind, reason } };
}

/**
 * Runs the body of one step. Known problems become a recorded failure; an unknown error is rethrown for Inngest to retry.
 * Returns Stop (the pipeline ends) or Go (the step's JSON result).
 */
async function guarded<T>(deps: WriterRunDeps, articleId: string, step: string, body: () => Promise<Go<T> | Stop>): Promise<Go<T> | Stop> {
  try {
    return await body();
  } catch (err) {
    const known = classifyFailure(err);
    if (!known) throw err;
    return failArticle(deps, articleId, step, known.kind, known.reason);
  }
}

type Loaded = { packet: TopicPacket } | { problem: { kind: FailureKind; reason: string } };

/** The packet this article is written from. Anything that no longer holds is a recorded problem, not a guess. */
async function loadPacket(deps: WriterRunDeps, article: ArticleDoc): Promise<Loaded> {
  const topic = await deps.source.getTopic(article.topicId);
  if (!topic) return { problem: { kind: "topic_changed", reason: "The topic no longer exists." } };
  if (topic.status !== "queued") return { problem: { kind: "topic_changed", reason: `The topic is no longer queued (it is "${topic.status}").` } };
  if (topic.packetVersion !== article.packetVersion) return { problem: { kind: "topic_changed", reason: "The queued brief version is missing or changed." } };
  const raw = await deps.source.getPacket(article.topicId, article.packetVersion);
  if (!raw) return { problem: { kind: "packet_invalid", reason: "No brief (Topic Packet) was found for this topic." } };
  const parsed = TopicPacket.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { problem: { kind: "packet_invalid", reason: `The brief does not match the Topic Packet schema (${first ? `${first.path.join(".") || "root"}: ${first.message}` : "unknown"}).` } };
  }
  if (parsed.data.packetVersion !== article.packetVersion) {
    return { problem: { kind: "topic_changed", reason: `Unexpected brief version (v${parsed.data.packetVersion}; this article started from v${article.packetVersion}).` } };
  }
  const problems = packetProblems(parsed.data);
  if (problems.length) return { problem: { kind: "packet_invalid", reason: `The brief is not usable: ${problems.join("; ")}.` } };
  return { packet: parsed.data };
}

export async function runArticleWrite(makeDeps: WriterDepsFactory, step: WriterStepApi, input: { articleId: string }): Promise<WriteOutcome> {
  const { articleId } = input;

  // 1. start: the article is requested (or resumed while writing), the topic is still queued, the packet is usable.
  const start = await step.run("start", async (): Promise<Go<{ hasOutline: boolean; units: number }> | Stop> => {
    const deps = await makeDeps();
    const article = await deps.store.get(articleId);
    if (!article) return stopped("article_not_found");
    if (article.status !== "requested" && article.status !== "writing") return stopped(`already_${article.status}`);
    return guarded(deps, articleId, "start", async () => {
      const loaded = await loadPacket(deps, article);
      if ("problem" in loaded) return failArticle(deps, articleId, "start", loaded.problem.kind, loaded.problem.reason);
      if (article.status === "requested" && (await deps.store.begin(articleId, deps.now())) === "stale") return stopped("stale_at_start");
      return { stop: false, value: { hasOutline: Boolean(article.outline), units: article.outline ? unitsOf(article.outline).length : 0 } };
    });
  });
  if (start.stop) return start.outcome;
  let units = start.value.units;

  // 2. outline: one model call. Skipped on a resume that already has an outline.
  if (!start.value.hasOutline) {
    const outline = await step.run("outline", async (): Promise<Go<{ units: number }> | Stop> => {
      const deps = await makeDeps();
      const article = await deps.store.get(articleId);
      if (!article || article.status !== "writing") return stopped("not_writing");
      if (article.outline) return { stop: false, value: { units: unitsOf(article.outline).length } };
      return guarded(deps, articleId, "outline", async () => {
        const loaded = await loadPacket(deps, article);
        if ("problem" in loaded) return failArticle(deps, articleId, "outline", loaded.problem.kind, loaded.problem.reason);
        const res = await createOutline(
          { client: deps.client, config: deps.config },
          { packet: loaded.packet, topicId: article.topicId, insight: article.insight, lengthMode: article.lengthMode },
        );
        const n = unitsOf(res.outline).length;
        if ((await deps.store.saveOutline(articleId, res.outline, n, deps.now())) === "stale") return stopped("stale_at_outline");
        return { stop: false, value: { units: n } };
      });
    });
    if (outline.stop) return outline.outcome;
    units = outline.value.units;
  }

  // 3. unit-1..N: one model call each, saved before the next starts, so a crash or a retry never pays twice.
  for (let n = 1; n <= units; n++) {
    const done = await step.run(`unit-${n}`, async (): Promise<Go<{ unit: number }> | Stop> => {
      const deps = await makeDeps();
      const article = await deps.store.get(articleId);
      if (!article || article.status !== "writing" || !article.outline) return stopped("not_writing");
      const outline = article.outline;
      if (article.draftUnits.some((u) => u.unit === n)) return { stop: false, value: { unit: n } };
      return guarded(deps, articleId, `unit-${n}`, async () => {
        const loaded = await loadPacket(deps, article);
        if ("problem" in loaded) return failArticle(deps, articleId, `unit-${n}`, loaded.problem.kind, loaded.problem.reason);
        const previous = article.draftUnits.filter((u) => u.unit < n).sort((a, b) => a.unit - b.unit);
        const res = await draftUnit(
          { client: deps.client, config: deps.config },
          { packet: loaded.packet, topicId: article.topicId, insight: article.insight, outline, unit: n, previous },
        );
        const saved = await deps.store.saveUnit(articleId, res.doc, units, deps.now());
        if (saved === "stale") return stopped("stale_at_unit");
        return { stop: false, value: { unit: n } };
      });
    });
    if (done.stop) return done.outcome;
  }

  // 4. finish: assemble, run the checks, save revision 1, point the article at it, then move the topic queued -> written.
  const finish = await step.run("finish", async (): Promise<Go<{ status: "drafted" | "held"; revision: number; words: number; failed: string[] }> | Stop> => {
    const deps = await makeDeps();
    const article = await deps.store.get(articleId);
    if (!article) return stopped("article_not_found");
    if (article.status === "drafted" || article.status === "held") {
      // A repeated finish (the revision was saved, the topic move may not have been): finish only the topic move.
      await deps.source.markWritten({ topicId: article.topicId, articleId, at: deps.now(), note: `article ${article.status}` });
      const rev = await deps.store.latestRevision(articleId);
      return { stop: false, value: { status: article.status, revision: rev?.revision ?? article.currentRevision, words: rev?.wordCount ?? 0, failed: [...new Set((rev?.checks.failures ?? []).map((f) => f.id))] } };
    }
    if (article.status !== "writing" || !article.outline) return stopped("not_writing");
    const outline = article.outline;
    return guarded(deps, articleId, "finish", async () => {
      const loaded = await loadPacket(deps, article);
      if ("problem" in loaded) return failArticle(deps, articleId, "finish", loaded.problem.kind, loaded.problem.reason);
      const usage = await deps.usage.runUsage(`article-${article.topicId}`);
      const built = buildRevision({
        articleId,
        topicId: article.topicId,
        siteId: article.siteId,
        revision: article.currentRevision + 1,
        packet: loaded.packet,
        outline,
        units: article.draftUnits,
        insight: article.insight,
        lengthMode: article.lengthMode,
        config: deps.config,
        promptVersions: { outline: OUTLINE_PROMPT_VERSION, draft: DRAFT_PROMPT_VERSION },
        models: deps.models,
        usage,
        now: deps.now(),
      });
      const saved = await deps.store.finish({ articleId, revision: built.revision, status: built.status, at: deps.now(), note: built.note });
      if (saved === "stale") return stopped("stale_at_finish");
      // The topic move is conditional on `queued`; if the topic changed meanwhile the article is still saved.
      await deps.source.markWritten({ topicId: article.topicId, articleId, at: deps.now(), note: `article ${built.status}` });
      return { stop: false, value: { status: built.status, revision: built.revision.revision, words: built.revision.wordCount, failed: [...new Set(built.revision.checks.failures.map((f) => f.id))] } };
    });
  });
  if (finish.stop) return finish.outcome;
  return { outcome: finish.value.status, articleId, revision: finish.value.revision, words: finish.value.words, failed: finish.value.failed };
}
