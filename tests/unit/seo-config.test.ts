/* eslint-disable @typescript-eslint/no-explicit-any -- these tests build deliberately malformed or partial records and fake drivers */
import { describe, expect, it } from "vitest";
import { buildSeoConfig, loadSeoConfig, SeoConfigError } from "@/lib/config/engine-3";

const raw = () => structuredClone(loadSeoConfig()) as unknown as Parameters<typeof buildSeoConfig>[0] & Record<string, any>;
const broken = (change: (c: Record<string, any>) => void) => {
  const c = raw();
  change(c);
  return () => buildSeoConfig(c);
};

describe("Engine 3 config", () => {
  it("loads, with the decisions of design v3", () => {
    const c = loadSeoConfig();
    expect(c.publish.blogPath).toBe("/blog");
    expect(c.publish.author.name).toBe("A H Khan");
    expect(c.publish.faqJsonLd).toBe(false);
    expect(c.rules.maxTags).toBe(4);
    expect(c.limits.monthlySubBudgetUsd).toBe(0.5);
    expect(c.taxonomy.categories).toHaveLength(5);
    expect(c.links.links.every((l) => l.status === "placeholder")).toBe(true);
  });

  it("refuses duplicate tags, unknown keys and a bad blog path", () => {
    expect(broken((c) => c.taxonomy.categories[1].tags.push("erp"))).toThrow(SeoConfigError);
    expect(broken((c) => (c.rules.surprise = 1))).toThrow(SeoConfigError);
    expect(broken((c) => (c.publish.blogPath = "blog/"))).toThrow(SeoConfigError);
  });

  it("refuses limits that cannot fit one step or the run budget", () => {
    expect(broken((c) => (c.limits.requestTimeoutMs = 200_000))).toThrow(/model step/);
    expect(broken((c) => (c.limits.attempts.primary = 9))).toThrow(/attempts/);
  });

  it("refuses off-site link paths, non-https addresses and a retry delay that shrinks", () => {
    expect(broken((c) => (c.links.links[0].path = "//evil.test"))).toThrow(SeoConfigError);
    expect(broken((c) => (c.publish.author.url = "javascript:alert(1)"))).toThrow(SeoConfigError);
    expect(broken((c) => (c.publish.publisher.logoUrl = "http://nafrok.com/logo.png"))).toThrow(SeoConfigError);
    expect(broken((c) => (c.limits.retries.baseDelayMs = 99_999))).toThrow(SeoConfigError);
    expect(broken((c) => (c.rules.assetTerms = ["Template"]))).toThrow(SeoConfigError);
  });

  it("has a master switch", () => {
    expect(loadSeoConfig().limits.enabled).toBe(true);
    expect(broken((c) => delete c.limits.enabled)).toThrow(SeoConfigError);
  });
});
