import type { SeoConfig } from "@/lib/config/engine-3";
import { seoConfigVersions } from "@/lib/config/engine-3";
import { SeoDraft } from "@/schemas/seo/draft";
import { analyseArticle, ANALYSIS_VERSION } from "./analyse/analyse";
import { assemblePacket, type AssembleResult, type DraftMeta, type SlugState } from "./assemble/assemble";
import type { Failure } from "./assemble/checks";
import type { Overrides } from "./assemble/overrides";
import { effectiveInput } from "./assemble/overrides";
import { ArticleView } from "./contract";
import { SeoKnownFailure } from "./failure";
import { loadSeoInput } from "./gate";
import { inputHash } from "./hash";
import type { ClaimMode, SeoBudget, SeoDrafter, SeoOverrideStore, SeoPacketStore, SeoSettingsStore, SeoSlugStore, SeoSource, SeoStateStore } from "./ports";
import { reserveSlug } from "./slugs";

/**
 * Engine 3, the pipeline for ONE article (design v3, section 5). Plain TypeScript; the Inngest function only supplies
 * `step` and a deps factory. Same rules as Engine 2's runner, written here so the engines share no code:
 * - The database is the truth. Every step rebuilds its deps and reloads the article; only small plain JSON moves between steps.
 * - Every state change is conditional, so a repeated event or a late step changes nothing.
 * - One model call per step. A known problem (cap, rate limit, unusable output) is recorded as `failed`; checks that
 *   cannot be fixed end as `held` and wait for you. Temporary failures are retried later by the sweeper (see
 *   `retryDue` in state.ts). An unknown error is rethrown so Inngest retries the step.
 * - The article, its brief and every Engine 1/2 record are only ever read.
 */
export type SeoRunDeps = {
  source: SeoSource;
  slugs: SeoSlugStore;
  states: SeoStateStore;
  packets: SeoPacketStore;
  overrides: SeoOverrideStore;
  settings: SeoSettingsStore;
  budget: SeoBudget;
  drafter: SeoDrafter;
  config: SeoConfig;
  now: () => Date;
  newId: () => string;
};
export type SeoDepsFactory = () => Promise<SeoRunDeps>;
export type SeoStepApi = { run<T>(name: string, fn: () => Promise<T>): Promise<T> };

export type SeoRunRequest = {
  articleId: string;
  /** The revision an event carried; a different current revision ends the run as stale. */
  expectedRevision?: number;
  mode: ClaimMode;
  /** Stable per trigger (the Inngest event id), so a retried gate step finds its own claim. */
  runKey?: string;
  /** A manual "Regenerate" passes a new value so an identical input still gets a fresh model answer. */
  salt?: string;
};

export type SeoOutcome =
  | { outcome: "skipped"; reason: string }
  | { outcome: "stale"; articleId: string }
  | { outcome: "failed"; kind: string; reason: string }
  | { outcome: "ready" | "held"; articleId: string; articleRevision: number; packetId?: string; reused?: boolean; reason?: string };

type Gate = { go: false; outcome: SeoOutcome } | { go: true; runId: string; revision: number; hash: string };
type Attempt =
  | { kind: "stale" }
  | { kind: "lost" }
  | { kind: "known"; failureKind: string; reason: string }
  | { kind: "drafted"; draft: unknown; meta: DraftMeta };
type Check = { status: AssembleResult["status"]; failures: Failure[] };

const ID = /^art_[0-9a-f-]{36}$/;
const short = (t: string, n = 400) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);
const summarise = (fs: Failure[]) => short(fs.map((f) => `${f.id}: ${f.message}`).join(" | "));

async function overridesOf(deps: SeoRunDeps, articleId: string): Promise<Overrides> {
  const rows = await deps.overrides.list(deps.config.site.siteId, articleId);
  return Object.fromEntries(rows.map((r) => [r.field, r.value]));
}

/** The most one call of this tier can cost (full input and output ceilings at the configured price). */
export function worstCaseUsd(config: SeoConfig, tier: "primary" | "escalation"): number {
  const c = config.limits.modelCalls.e3_seo;
  const p = config.limits.pricing[tier];
  return (c.maxInputTokens * p.inputUsdPerMillion + c.maxOutputTokens * p.outputUsdPerMillion) / 1_000_000;
}

/** Plan of model attempts: the cheap model first, the strong model last, never more than the run budget allows. */
export function attemptPlan(config: SeoConfig): Array<"primary" | "escalation"> {
  const l = config.limits;
  const plan = [...Array<"primary">(l.attempts.primary).fill("primary"), ...Array<"escalation">(l.attempts.escalation).fill("escalation")];
  return plan.slice(0, l.runBudget.maxModelCalls);
}

async function assembleFor(deps: SeoRunDeps, a: { articleId: string; revision: number; draft: SeoDraft; meta: DraftMeta; packetId: string; seoRevision: number; hash: string }): Promise<{ stale: true } | { stale: false; result: AssembleResult }> {
  const g = await loadSeoInput(deps.source, { articleId: a.articleId, expectedRevision: a.revision });
  if (!g.ok) return g.reason === "stale_revision" || g.reason === "not_drafted" ? { stale: true } : { stale: false, result: { status: "held", warnings: [], failures: [{ id: "S11", message: `Input no longer loads: ${g.reason}.`, retryable: false }] } };
  const siteId = deps.config.site.siteId;
  const overrides = await overridesOf(deps, a.articleId);
  const wanted = [...new Set([a.draft.slug.trim(), typeof overrides.slug === "string" ? overrides.slug.trim() : ""].filter(Boolean))];
  const known = new Map<string, SlugState>();
  for (const s of wanted) {
    const row = await deps.slugs.get(siteId, s);
    known.set(s, !row ? "free" : row.articleId === a.articleId ? "mine" : "taken");
  }
  const active = await deps.slugs.getActive(siteId, a.articleId);
  const result = assemblePacket(g.input, a.draft, a.meta, overrides, deps.config, {
    packetId: a.packetId,
    seoRevision: a.seoRevision,
    inputHash: a.hash,
    now: deps.now(),
    articleRevisionNow: g.input.article.currentRevision,
    slugState: (s) => known.get(s) ?? "free",
    ...(active?.state === "frozen" ? { frozenSlug: active.slug } : {}),
  });
  return { stale: false, result };
}

/** `config` is passed in because reading it between steps must not open a database connection. */
export async function runSeoPrepare(makeDeps: SeoDepsFactory, step: SeoStepApi, req: SeoRunRequest, config: SeoConfig): Promise<SeoOutcome> {
  if (!ID.test(req.articleId)) return { outcome: "skipped", reason: "bad_request" };

  // 1. gate: switches, input, hash, claim, reuse
  const gate = await step.run("gate", async (): Promise<Gate> => {
    const deps = await makeDeps();
    const siteId = deps.config.site.siteId;
    const skip = (reason: string): Gate => ({ go: false, outcome: { outcome: "skipped", reason } });
    if (!deps.config.limits.enabled) return skip("disabled");
    if (await deps.settings.isPaused(siteId)) return skip("paused");
    if (!deps.drafter.ready) return skip("model_not_connected");
    const g = await loadSeoInput(deps.source, { articleId: req.articleId, expectedRevision: req.expectedRevision });
    if (!g.ok) {
      // A broken or missing upstream record will not fix itself: record it once so the sweeper stops asking.
      if (g.reason === "contract_mismatch" || g.reason === "packet_missing" || g.reason === "revision_missing") {
        const art = ArticleView.safeParse(await deps.source.getArticle(req.articleId));
        // An unreadable article record has no revision of its own to quote, so the event's is used.
        const broken = art.success ? art.data.currentRevision : req.expectedRevision;
        if (broken) {
          const runId = `seo-${req.articleId}-r${broken}-${req.runKey ?? "load"}`;
          const c = await deps.states.claim({ siteId, articleId: req.articleId, articleRevision: broken, runId, mode: req.mode, now: deps.now() });
          if (c === "claimed") await deps.states.finish({ siteId, articleId: req.articleId, runId, articleRevision: broken, now: deps.now(), status: "failed", failure: { kind: g.reason, reason: short(g.detail) } });
        }
      }
      return skip(g.reason);
    }
    const revision = g.input.article.currentRevision;
    const activeSlug = await deps.slugs.getActive(siteId, req.articleId);
    const overrides = await overridesOf(deps, req.articleId);
    const eff = effectiveInput(g.input, overrides);
    const hash = inputHash({
      title: eff.revision.title,
      summary: eff.revision.summary,
      body: eff.revision.bodyMarkdown,
      packetVersion: eff.article.packetVersion,
      keywords: [eff.packet.primaryKeyword, eff.packet.secondaryKeywords],
      rules: { ...seoConfigVersions(deps.config), analysis: ANALYSIS_VERSION },
      overrides,
      brief: { insight: eff.article.insight ?? "", questions: eff.packet.relatedQuestions, timeSensitive: eff.packet.timeSensitive, expiresAt: eff.packet.expiresAt && eff.packet.expiresAt.getTime() < deps.now().getTime() ? "expired" : (eff.packet.expiresAt?.toISOString() ?? ""), faqHeading: eff.article.outline?.sections.find((x) => x.kind === "faq")?.heading ?? "" },
      revisionFacts: { words: eff.revision.wordCount, sources: eff.revision.sourcesUsed.map((x) => x.url), claims: eff.revision.claimsToVerify, notes: eff.revision.checks?.notes ?? [] },
      frozenSlug: activeSlug?.state === "frozen" ? activeSlug.slug : "",
      drafter: deps.drafter.id,
      salt: req.salt ?? "",
    });
    const runId = `seo-${req.articleId}-r${revision}-${req.runKey ?? deps.newId().slice(0, 8)}`;
    const claim = await deps.states.claim({ siteId, articleId: req.articleId, articleRevision: revision, runId, mode: req.mode, now: deps.now(), salted: !!req.salt });
    if (claim === "busy") return skip("busy");
    if (claim === "skip") return skip("already_prepared");
    const same = await deps.packets.findByHash(siteId, req.articleId, revision, hash);
    if (same) {
      await deps.states.finish({ siteId, articleId: req.articleId, runId, articleRevision: revision, now: deps.now(), status: "ready", packetId: same._id, note: "unchanged input, packet reused" });
      return { go: false, outcome: { outcome: "ready", articleId: req.articleId, articleRevision: revision, packetId: same._id, reused: true } };
    }
    const spend = await deps.budget.monthToDateUsd();
    if (spend >= deps.config.limits.monthlySubBudgetUsd) {
      const reason = `Engine 3's monthly budget of $${deps.config.limits.monthlySubBudgetUsd} is used up ($${spend.toFixed(3)}).`;
      await deps.states.finish({ siteId, articleId: req.articleId, runId, articleRevision: revision, now: deps.now(), status: "failed", failure: { kind: "budget", reason } });
      return { go: false, outcome: { outcome: "failed", kind: "budget", reason } };
    }
    return { go: true, runId, revision, hash };
  });
  if (!gate.go) return gate.outcome;

  const release = async (name: string, status: "held" | "failed", kind: string, reason: string, packetId?: string) =>
    step.run(name, async () => {
      const deps = await makeDeps();
      await deps.states.finish({ siteId: deps.config.site.siteId, articleId: req.articleId, runId: gate.runId, articleRevision: gate.revision, now: deps.now(), status, failure: { kind, reason: short(reason) }, ...(packetId ? { packetId } : {}) });
    });
  const staleOut = async (): Promise<SeoOutcome> => {
    await release("release-stale", "failed", "stale", "The article moved to a newer revision while this run was working; the new revision is prepared on its own.");
    return { outcome: "stale", articleId: req.articleId };
  };

  // 2. attempts: one model call per step, then a code check per step
  const plan = attemptPlan(config);
  let problems: Failure[] = [];
  let calls = 0;
  let cost = 0;
  let last: Failure[] = [];
  // What the whole run has used so far, so the saved packet records failed attempts too, not only the last call.
  const total: DraftMeta = { models: [], tokens: { input: 0, output: 0 }, costUsd: 0 };
  for (let i = 0; i < plan.length; i++) {
    const n = i + 1;
    const tier = plan[i]!;
    const attempt = await step.run(`draft-${n}`, async (): Promise<Attempt> => {
      const deps = await makeDeps();
      const siteId = deps.config.site.siteId;
      const g = await loadSeoInput(deps.source, { articleId: req.articleId, expectedRevision: gate.revision });
      if (!g.ok) {
        if (g.reason === "stale_revision" || g.reason === "not_drafted") return { kind: "stale" };
        return { kind: "known", failureKind: g.reason, reason: short(g.detail) };
      }
      if (!(await deps.states.touch(siteId, req.articleId, gate.runId, deps.now()))) return { kind: "lost" };
      if (await deps.settings.isPaused(siteId)) return { kind: "known", failureKind: "paused", reason: "Engine 3 was paused while this was running. It is picked up again after you resume." };
      const eff = effectiveInput(g.input, await overridesOf(deps, req.articleId));
      const analysis = analyseArticle(eff, deps.config, { now: deps.now() });
      try {
        // The monthly sub-budget is re-read before every model call, not only when the run starts.
        const month = await deps.budget.monthToDateUsd();
        if (month + worstCaseUsd(deps.config, tier) >= deps.config.limits.monthlySubBudgetUsd) return { kind: "known", failureKind: "budget", reason: `Engine 3's monthly budget of $${deps.config.limits.monthlySubBudgetUsd} is used up ($${month.toFixed(3)}).` };
        const r = await deps.drafter.draft({ input: eff, analysis, config: deps.config, tier, attempt: n, problems, runId: gate.runId });
        // The usage log is the truth for money spent (an unusable answer still costs); never report less than it says.
        const used = deps.drafter.runUsage ? await deps.drafter.runUsage(gate.runId).catch(() => undefined) : undefined;
        const meta = used
          ? {
              ...r.meta,
              costUsd: Math.max(r.meta.costUsd, used.costUsd - cost),
              tokens: { input: Math.max(r.meta.tokens.input, (used.inputTokens ?? 0) - total.tokens.input), output: Math.max(r.meta.tokens.output, (used.outputTokens ?? 0) - total.tokens.output) },
            }
          : r.meta;
        return { kind: "drafted", draft: r.draft, meta };
      } catch (e) {
        if (e instanceof SeoKnownFailure) return { kind: "known", failureKind: e.kind, reason: short(e.message) };
        throw e;
      }
    });
    if (attempt.kind === "stale") return staleOut();
    if (attempt.kind === "lost") return { outcome: "skipped", reason: "claim_lost" };
    if (attempt.kind === "known") {
      await release(`fail-${n}`, "failed", attempt.failureKind, attempt.reason);
      return { outcome: "failed", kind: attempt.failureKind, reason: attempt.reason };
    }
    calls += 1;
    cost += attempt.meta.costUsd;
    total.models = [...new Set([...total.models, ...attempt.meta.models])];
    total.tokens = { input: total.tokens.input + attempt.meta.tokens.input, output: total.tokens.output + attempt.meta.tokens.output };
    total.costUsd = cost;

    const parsed = SeoDraft.safeParse(attempt.draft);
    const check = await step.run(`check-${n}`, async (): Promise<Check> => {
      if (!parsed.success) {
        const u = attempt.draft as { unusable?: string; detail?: string } | null;
        if (u && typeof u === "object" && typeof u.unusable === "string") {
          const why = u.unusable === "truncated" ? "was cut off before it finished. Be shorter: keep imageBrief to two sentences and give exactly the required number of options" : "was not valid for the required shape. Return only the JSON object with every field";
          return { status: "retry", failures: [{ id: "S1", message: `Your last answer ${why}.${u.detail ? ` (${short(u.detail)})` : ""}`, retryable: true }] };
        }
        const issues = parsed.error.issues.slice(0, 4).map((x) => `${x.path.join(".") || "(root)"} (${x.code})`).join(", ");
        return { status: "retry", failures: [{ id: "S1", message: `The answer does not fit the required shape: ${issues}.`, retryable: true }] };
      }
      const deps = await makeDeps();
      const r = await assembleFor(deps, { articleId: req.articleId, revision: gate.revision, draft: parsed.data, meta: { ...total }, packetId: "seo_00000000-0000-4000-8000-000000000000", seoRevision: 1, hash: gate.hash });
      if (r.stale) return { status: "stale", failures: [] };
      return { status: r.result.status, failures: r.result.failures };
    });
    if (check.status === "stale") return staleOut();

    if (check.status === "ready") {
      // 3. save: recompute with the real ids, re-check the revision, claim the slug, insert, move the state
      const saved = await step.run(`save-${n}`, async (): Promise<SeoOutcome | { stale: true }> => {
        const deps = await makeDeps();
        const siteId = deps.config.site.siteId;
        const data = SeoDraft.parse(attempt.kind === "drafted" ? attempt.draft : null);
        const existing = await deps.packets.findByHash(siteId, req.articleId, gate.revision, gate.hash);
        if (existing) {
          await deps.states.finish({ siteId, articleId: req.articleId, runId: gate.runId, articleRevision: gate.revision, now: deps.now(), status: "ready", packetId: existing._id, note: "packet already saved by an earlier try" });
          return { outcome: "ready", articleId: req.articleId, articleRevision: gate.revision, packetId: existing._id, reused: true };
        }
        const seoRevision = await deps.packets.nextSeoRevision(siteId, req.articleId, gate.revision);
        const packetId = `seo_${deps.newId()}`;
        const r = await assembleFor(deps, { articleId: req.articleId, revision: gate.revision, draft: data, meta: { ...total, models: [...total.models], tokens: { ...total.tokens } }, packetId, seoRevision, hash: gate.hash });
        if (r.stale) return { stale: true };
        if (r.result.status !== "ready") {
          const reason = summarise(r.result.failures);
          await deps.states.finish({ siteId, articleId: req.articleId, runId: gate.runId, articleRevision: gate.revision, now: deps.now(), status: "held", failure: { kind: "validation", reason } });
          return { outcome: "held", articleId: req.articleId, articleRevision: gate.revision, reason };
        }
        const slug = await reserveSlug(deps.slugs, { siteId, articleId: req.articleId, slug: r.result.packet.slug, now: deps.now() });
        if (!slug.ok) {
          if (slug.reason === "conflict") throw new Error("slug conflict: another run changed this article's slug; retrying");
          const reason = `Slug "${r.result.packet.slug}" could not be reserved (${slug.reason}).`;
          await deps.states.finish({ siteId, articleId: req.articleId, runId: gate.runId, articleRevision: gate.revision, now: deps.now(), status: "held", failure: { kind: "slug", reason } });
          return { outcome: "held", articleId: req.articleId, articleRevision: gate.revision, reason };
        }
        if ((await deps.packets.insert(r.result.packet)) === "duplicate") throw new Error("packet revision already exists; retrying");
        const done = await deps.states.finish({ siteId, articleId: req.articleId, runId: gate.runId, articleRevision: gate.revision, now: deps.now(), status: "ready", packetId });
        if (done === "stale") return { outcome: "skipped", reason: "claim_lost" };
        return { outcome: "ready", articleId: req.articleId, articleRevision: gate.revision, packetId };
      });
      if ("stale" in saved) return staleOut();
      return saved;
    }

    if (check.status === "held") {
      const reason = summarise(check.failures);
      await release(`hold-${n}`, "held", "validation", reason);
      return { outcome: "held", articleId: req.articleId, articleRevision: gate.revision, reason };
    }

    // retry: feed the problems to the next attempt, within the run budget
    last = check.failures;
    problems = check.failures;
    const budget = config.limits.runBudget;
    if (calls >= budget.maxModelCalls || cost >= budget.maxCostUsd) break;
  }

  const reason = `No attempt passed the checks. Last problems: ${summarise(last)}`;
  await release("hold-exhausted", "held", "retries_exhausted", reason);
  return { outcome: "held", articleId: req.articleId, articleRevision: gate.revision, reason };
}
