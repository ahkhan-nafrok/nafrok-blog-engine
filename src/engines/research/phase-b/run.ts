import type { ModelError } from "@/lib/ai/types";
import { loadEngine1Config } from "@/lib/config/engine-1";
import type { BriefState } from "@/schemas";
import { SerpBudgetError } from "@/tools/serp/gateway";
import { SerpProviderError } from "@/tools/serp/types";
import { cleanWebText, findInjection } from "@/tools/text/untrusted";
import { BRIEF_SYSTEM_PROMPT } from "../prompts/brief";
import { runQualityGate, type GateSettings } from "../quality-gate/gate";
import { siteKey } from "../quality-gate/text";
import type { StepApi } from "../phase-a/ports";
import { assemblePacket } from "./assemble";
import { isNonArticleSite, stripTrackingParams } from "./clean";
import { MAX_PAGES, buildBriefContext, type PageRead, type SerpSnapshot } from "./context";
import { BriefOutput } from "./schema";
import type { BriefDeps, BriefDepsFactory, BriefParams, BriefResult } from "./types";

type SerpItem = { url: string; title: string; domain: string; snippet: string };
type SerpStep =
  | { ok: true; query: string; retrievedAt: string; related: string[]; paa: string[]; results: SerpItem[] }
  | { ok: false; kind: "paused" | "budget" | "provider" | "empty"; reason: string };
type PageStep = ({ ok: true } & PageRead) | { ok: false; url: string; reason: string };
type BriefStep =
  | { ok: true; output: BriefOutput; model: string; costUsd: number }
  | { ok: false; kind: "paused" | "budget" | "rate_limited" | "failed"; reason: string };

const NON_HTML_EXT = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|png|jpe?g|gif|mp4|mp3)(\?|#|$)/i;
/** Results tried to end up with MAX_PAGES readable pages: a page that cannot be read is replaced by the next site. */
const MAX_CANDIDATES = 8;
const MAX_STATE_REASONS = 12;
const MAX_CANDIDATE_JSON = 12_000;

/** Engines may only import types from src/lib/ai, so the error class is recognised by its name. */
const isModelError = (e: unknown): e is ModelError => e instanceof Error && e.name === "ModelError" && "kind" in e;

/** Pure. The first `limit` results from distinct sites, skipping our own site, video/social sites and files that are not web pages. */
export function pickPages(results: SerpItem[], ownBaseUrl: string, limit: number = MAX_PAGES): SerpItem[] {
  const own = siteKey(ownBaseUrl);
  const seen = new Set<string>();
  const out: SerpItem[] = [];
  for (const r of results) {
    const key = siteKey(r.domain || r.url);
    if (!key || key === own || seen.has(key) || isNonArticleSite(key) || NON_HTML_EXT.test(r.url)) continue;
    seen.add(key);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

const gateSettings = (d: BriefDeps): GateSettings => ({
  ...d.config.thresholds.qualityGate,
  freshnessWindowDays: d.config.thresholds.pipeline.freshnessWindowDays,
  registry: d.config.thresholds.registry,
});

const state = (outcome: BriefState["outcome"], at: Date, reasons: string[], extra: Partial<BriefState> = {}): BriefState => ({
  outcome,
  at,
  reasons: reasons.slice(0, MAX_STATE_REASONS).map((r) => r.slice(0, 400)),
  ...extra,
});

/**
 * Engine 1, Phase B (file 03, B10): the brief for ONE approved topic, built from this topic's data only.
 * Steps: start -> serp -> page-1..page-5 -> brief -> finish. The same code runs under Inngest and the local runner.
 * A failed attempt leaves the topic `approved` with the reason recorded; nothing here ever retries in a loop.
 */
export async function runPhaseB(makeDeps: BriefDepsFactory, steps: StepApi, params: BriefParams): Promise<BriefResult> {
  const { topicId } = params;
  const changed = (updatedAt: Date) => params.expectedUpdatedAt !== undefined && updatedAt.getTime() !== params.expectedUpdatedAt;
  const budgetId = `brief-${topicId}`;

  const start = await steps.run("start", async () => {
    const d = await makeDeps();
    if (await d.isPaused()) return { ok: false as const, reason: "paused" as const };
    const topic = await d.store.getTopic(topicId);
    if (!topic) return { ok: false as const, reason: "not_found" as const };
    if (topic.status !== "approved" || changed(topic.updatedAt)) return { ok: false as const, reason: "not_approved" as const, status: topic.status };
    return { ok: true as const, keyword: topic.displayKeyword, approvedAt: topic.updatedAt.getTime() };
  });
  if (!start.ok) return { outcome: "skipped", reason: start.reason, ...("status" in start ? { status: start.status } : {}) };

  // 1. One live SERP lookup for the primary keyword (cache is limited to this topic's brief by the gateway).
  const serp = await steps.run<SerpStep>("serp", async () => {
    const d = await makeDeps();
    if (await d.isPaused()) return { ok: false, kind: "paused", reason: "engine paused" };
    try {
      const { response } = await d.serp.search({ runId: budgetId, tier: "phase_b", query: start.keyword, ttlKind: "phaseB" });
      if (response.organicResults.length === 0) {
        await d.store.recordBriefState(topicId, state("technical_failure", d.now(), ["The search returned no results for this keyword."]), start.approvedAt);
        return { ok: false, kind: "empty", reason: "no results" };
      }
      return {
        ok: true,
        query: response.query,
        retrievedAt: response.retrievedAt.toISOString(),
        related: response.relatedSearches,
        paa: response.peopleAlsoAsk,
        results: response.organicResults.map((r) => ({ url: r.url, title: r.title, domain: r.domain, snippet: r.snippet })),
      };
    } catch (err) {
      if (err instanceof SerpBudgetError) {
        await d.store.recordBriefState(topicId, state("budget_stopped", d.now(), [`Search budget: ${err.reason} (${err.detail})`]), start.approvedAt);
        return { ok: false, kind: "budget", reason: err.reason };
      }
      if (err instanceof SerpProviderError) {
        await d.store.recordBriefState(topicId, state("technical_failure", d.now(), [`Search failed: ${err.outcome}: ${err.message}`]), start.approvedAt);
        return { ok: false, kind: "provider", reason: err.outcome };
      }
      throw err;
    }
  });
  if (!serp.ok) {
    if (serp.kind === "paused") return { outcome: "skipped", reason: "paused" };
    if (serp.kind === "budget") return { outcome: "stopped", reason: "serp_budget" };
    return { outcome: "failed", reason: serp.kind === "empty" ? "no search results" : "search failed" };
  }

  // 2. Titles and H1 to H3 headings of the top results: one step per page, so a slow site costs one step, not the run.
  const picks = pickPages(serp.results, loadEngine1Config().site.baseUrl, MAX_CANDIDATES); // config only: no database work between steps
  const pages: PageRead[] = [];
  const skipped: Array<{ url: string; reason: string }> = [];
  for (let i = 0; i < picks.length && pages.length < MAX_PAGES; i++) {
    const pick = picks[i];
    if (!pick) continue;
    const page = await steps.run<PageStep>(`page-${i + 1}`, async () => {
      const d = await makeDeps();
      const r = await d.headings.read(pick.url);
      if (!r.ok) return { ok: false, url: pick.url, reason: r.reason };
      const snippet = cleanWebText(pick.snippet, 300);
      return {
        ok: true,
        url: stripTrackingParams(r.finalUrl),
        title: r.title || cleanWebText(pick.title, 160),
        domain: pick.domain,
        snippet: findInjection(snippet) ? "" : snippet,
        headings: r.headings,
      };
    });
    if (page.ok) pages.push({ url: page.url, title: page.title, domain: page.domain, snippet: page.snippet, headings: page.headings });
    else skipped.push({ url: page.url, reason: page.reason });
  }
  const snapshot: SerpSnapshot = { query: serp.query, retrievedAt: new Date(serp.retrievedAt), related: serp.related, paa: serp.paa };

  // 3. One model call (Luna), fresh context, this topic's data only.
  const brief = await steps.run<BriefStep>("brief", async () => {
    const d = await makeDeps();
    if (await d.isPaused()) return { ok: false, kind: "paused", reason: "engine paused" };
    const topic = await d.store.getTopic(topicId);
    if (!topic || topic.status !== "approved" || changed(topic.updatedAt)) return { ok: false, kind: "failed", reason: "topic is no longer approved" };
    const ctx = buildBriefContext(topic, snapshot, pages, d.config);
    let lastMessage = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await d.model.call({
          stage: "e1_brief",
          role: "light",
          system: BRIEF_SYSTEM_PROMPT,
          input: ctx.input,
          schema: BriefOutput,
          schemaName: "topic_brief",
          ceiling: d.config.limits.modelCalls.e1_brief,
          runId: budgetId,
          topicId,
        });
        return { ok: true, output: r.output, model: r.usage.model, costUsd: r.usage.costUsd };
      } catch (err) {
        if (!isModelError(err)) throw err;
        lastMessage = err.message;
        if (err.kind === "budget") {
          await d.store.recordBriefState(topicId, state("budget_stopped", d.now(), [`Spend limit: ${err.message}`]), start.approvedAt);
          return { ok: false, kind: "budget", reason: err.message };
        }
        if (err.kind === "rate_limited") {
          await d.store.recordBriefState(topicId, state("rate_limited", d.now(), [`The model provider is rate limiting: ${err.message}`]), start.approvedAt);
          return { ok: false, kind: "rate_limited", reason: err.message };
        }
        if (err.kind !== "schema_invalid" || attempt === 2) break; // one retry, and only for unusable output
      }
    }
    await d.store.recordBriefState(topicId, state("technical_failure", d.now(), [`The model call failed: ${lastMessage}`]), start.approvedAt);
    return { ok: false, kind: "failed", reason: lastMessage };
  });
  if (!brief.ok) {
    if (brief.kind === "paused") return { outcome: "skipped", reason: "paused" };
    if (brief.kind === "budget") return { outcome: "stopped", reason: "spend_cap" };
    if (brief.kind === "rate_limited") return { outcome: "stopped", reason: "rate_limited" };
    return { outcome: "failed", reason: brief.reason };
  }

  // 4. Build the packet from data, run the Quality Gate, then store it and move the topic on.
  return steps.run<BriefResult>("finish", async () => {
    const d = await makeDeps();
    const topic = await d.store.getTopic(topicId);
    if (!topic || topic.status !== "approved" || changed(topic.updatedAt)) return { outcome: "skipped", reason: "not_approved", ...(topic ? { status: topic.status } : {}) };
    const now = d.now();
    const version = (await d.store.latestPacketVersion(topicId)) + 1;
    const ctx = buildBriefContext(topic, snapshot, pages, d.config);
    const { candidate } = assemblePacket({
      topic, serp: snapshot, pages, skipped, ctx, brief: brief.output, model: brief.model, version, config: d.config, now,
    });
    const primaryHosts = d.config.feeds.sources.filter((s) => s.primary).map((s) => safeHost(s.url));
    const gate = runQualityGate(candidate, gateSettings(d), { topic, existing: await d.store.loadExisting(), primaryHosts, now });

    if (!gate.passed || !gate.packet) {
      const reasons = gate.failures.map((f) => `${f.id}: ${f.message}`);
      await d.store.recordBriefState(
        topicId,
        state("gate_failed", now, reasons, { candidateJson: JSON.stringify(candidate).slice(0, MAX_CANDIDATE_JSON) }),
        start.approvedAt,
      );
      return { outcome: "gate_failed", failures: reasons };
    }

    const packet = gate.packet;
    if (packet.trail) packet.trail.gate.notes = [...packet.trail.gate.notes, ...gate.notes];
    // A competing run may have stored different content at the same version.
    if ((await d.store.insertPacket(packet)) === "exists") throw new Error("Brief version conflict. Retry from the current topic.");
    const moved = await d.store.markBriefReady({
      expectedUpdatedAt: start.approvedAt,
      topicId,
      packetVersion: version,
      at: now,
      note: `brief v${version} passed the quality gate${packet.riskFlags.includes("thin_evidence") ? " (thin evidence)" : ""}`,
    });
    if (moved === "stale") return { outcome: "skipped", reason: "not_approved" };
    return { outcome: "ready", packetVersion: version, flags: packet.riskFlags, notes: packet.trail?.gate.notes ?? [] };
  });
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}