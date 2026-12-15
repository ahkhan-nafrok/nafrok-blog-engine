import { describe, expect, it } from "vitest";
import { standinDrafter } from "@/engines/seo/draft/standin";
import { SeoKnownFailure } from "@/engines/seo/failure";
import type { SeoDrafter } from "@/engines/seo/ports";
import { runSeoPrepare } from "@/engines/seo/run";
import { nextRetries, RETRY_DELAYS_MS, retryDue } from "@/engines/seo/state";
import { findNeedingSeo } from "@/engines/seo/sweep";
import type { SeoStateDoc } from "@/schemas/seo/store";
import { makeHarness, SITE, type Harness } from "../helpers/seo-memory";

const HOUR = 3_600_000;
const at = new Date("2026-12-11T00:00:00Z");
const later = (ms: number) => new Date(at.getTime() + ms);
const failed = (kind: string, retries = 0): SeoStateDoc => ({ _id: "x", siteId: SITE, articleId: "art_00000000-0000-4000-8000-00000000000a", articleRevision: 1, status: "failed", retries, failure: { kind, reason: "r", at }, history: [], createdAt: at, updatedAt: at });

describe("retryDue", () => {
  it("waits longer each time for a temporary error, then stops", () => {
    RETRY_DELAYS_MS.forEach((wait, n) => {
      expect(retryDue(failed("rate_limited", n), later(wait - 1))).toBe(false);
      expect(retryDue(failed("provider_error", n), later(wait))).toBe(true);
    });
    expect(retryDue(failed("provider_error", RETRY_DELAYS_MS.length), later(1000 * HOUR))).toBe(false);
  });
  it("resumes a budget failure only in a new month", () => {
    expect(retryDue(failed("budget"), new Date("2026-12-31T23:59:59Z"))).toBe(false);
    expect(retryDue(failed("budget"), new Date("2027-01-01T00:00:00Z"))).toBe(true);
  });
  it("leaves everything else alone", () => {
    for (const kind of ["crashed", "contract_mismatch", "packet_missing", "stale", "oversize"]) expect(retryDue(failed(kind), later(1000 * HOUR))).toBe(false);
    expect(retryDue({ ...failed("rate_limited"), status: "held" }, later(1000 * HOUR))).toBe(false);
  });
  it("counts only automatic retries of the same revision", () => {
    expect(nextRetries(failed("rate_limited", 1), { articleRevision: 1, mode: "auto" })).toBe(2);
    expect(nextRetries(failed("rate_limited", 1), { articleRevision: 1, mode: "manual" })).toBe(0);
    expect(nextRetries(failed("rate_limited", 1), { articleRevision: 2, mode: "auto" })).toBe(0);
    expect(nextRetries(failed("budget", 2), { articleRevision: 1, mode: "auto" })).toBe(0);
  });
});

const sweep = (h: Harness) => findNeedingSeo({ source: h.source, states: h.stateStore, settings: h.settings, config: h.config, now: h.deps.now, drafterReady: true }, 5);
const run = (h: Harness, key: string) => runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "auto", runKey: key }, h.config);

describe("a temporary failure heals itself", () => {
  it("is offered again after the wait and succeeds", async () => {
    let down = true;
    const flaky: SeoDrafter = { id: "flaky", ready: true, async draft(req) { if (down) throw new SeoKnownFailure("rate_limited", "429"); return standinDrafter.draft(req); } };
    const h = makeHarness({ drafter: flaky });
    expect((await run(h, "a")).outcome).toBe("failed");
    expect((await sweep(h)).articles).toEqual([]);
    h.clock.now = new Date(h.clock.now.getTime() + HOUR);
    h.deps.now = () => h.clock.now;
    expect((await sweep(h)).articles).toHaveLength(1);
    down = false;
    expect((await run(h, "b")).outcome).toBe("ready");
  });

  it("never retries a failed Regenerate, so the newer packet is not replaced", async () => {
    let down = false;
    const flaky: SeoDrafter = { id: "flaky", ready: true, async draft(req) { if (down) throw new SeoKnownFailure("rate_limited", "429"); return standinDrafter.draft(req); } };
    const h = makeHarness({ drafter: flaky });
    const manual = (key: string, salt: string) => runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "manual", runKey: key, salt }, h.config);
    await run(h, "a");
    await manual("b", "s1");
    const current = h.states.get(`${SITE}:${h.articleId}`)!.currentPacketId;
    down = true;
    expect((await manual("c", "s2")).outcome).toBe("failed");
    h.clock.now = new Date(h.clock.now.getTime() + 48 * HOUR);
    expect((await sweep(h)).articles).toEqual([]);
    expect(h.states.get(`${SITE}:${h.articleId}`)!.currentPacketId).toBe(current);
  });

  it("gives up after the last retry", async () => {
    const dead: SeoDrafter = { id: "dead", ready: true, async draft() { throw new SeoKnownFailure("provider_error", "500"); } };
    const h = makeHarness({ drafter: dead });
    let runs = 0;
    for (let i = 0; i < 10; i++) {
      h.clock.now = new Date(h.clock.now.getTime() + 25 * HOUR);
      if (i === 0 || (await sweep(h)).articles.length) {
        await run(h, `k${i}`);
        runs++;
      }
    }
    expect(runs).toBe(1 + RETRY_DELAYS_MS.length);
  });
});

describe("sweeper reach", () => {
  it("skips records with no usable revision instead of blocking the queue", async () => {
    const h = makeHarness({ drafter: standinDrafter });
    const rows = [0, Number.NaN, 0, Number.NaN, 0, 1].map((currentRevision, i) => ({ articleId: `art_${String(i).padStart(36, "0")}`, currentRevision }));
    h.source.listDraftedPage = async () => rows;
    expect((await sweep(h)).articles).toEqual([rows[5]]);
  });

  it("finds an article far beyond the first page", async () => {
    const h = makeHarness({ drafter: standinDrafter });
    const ids = Array.from({ length: 450 }, (_, i) => `art_${String(i).padStart(36, "0")}`);
    h.source.listDraftedPage = async (after, limit) => ids.filter((i) => after === null || i > after).slice(0, limit).map((articleId) => ({ articleId, currentRevision: 1 }));
    h.stateStore.getMany = async (_s, wanted) => wanted.filter((i) => i !== ids[430]).map((articleId) => ({ ...failed("crashed"), articleId }));
    expect((await sweep(h)).articles).toEqual([{ articleId: ids[430], currentRevision: 1 }]);
  });
});
