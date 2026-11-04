import { describe, expect, it } from "vitest";
import { ConfigError, configVersions, loadEngine1Config } from "@/lib/config/engine-1";
import { ThresholdsConfig } from "@/schemas";

describe("engine 1 config", () => {
  const cfg = loadEngine1Config();

  it("loads and validates every file", () => {
    expect(Object.keys(cfg).sort()).toEqual(
      [
        "competitors",
        "exclusions",
        "feeds",
        "heavyDomains",
        "limits",
        "seeds",
        "servicesMap",
        "site",
        "thresholds",
      ].sort(),
    );
  });

  it("reports a version for every file", () => {
    const v = configVersions(cfg);
    expect(Object.values(v).every((n) => Number.isInteger(n) && n > 0)).toBe(true);
  });

  it("scoring weights sum to 100", () => {
    const w = cfg.thresholds.scoring.weights;
    expect(
      w.relevance + w.intentFit + w.evidenceStrength + w.competitionProxy + w.businessValue,
    ).toBe(100);
  });

  it("rejects weights that do not sum to 100", () => {
    const bad = structuredClone(cfg.thresholds);
    bad.scoring.weights.relevance = 31;
    expect(ThresholdsConfig.safeParse(bad).success).toBe(false);
  });

  it("rejects inverted registry thresholds", () => {
    const bad = structuredClone(cfg.thresholds);
    bad.registry.cannibalizationMin = 0.9;
    expect(ThresholdsConfig.safeParse(bad).success).toBe(false);
  });

  it("has no duplicate seeds and no seed containing a blocked term", () => {
    const phrases = cfg.seeds.seeds.map((s) => s.phrase.toLowerCase());
    expect(new Set(phrases).size).toBe(phrases.length);
    for (const p of phrases) {
      for (const t of cfg.exclusions.blockedTerms) expect(p.includes(t.toLowerCase())).toBe(false);
    }
  });

  it("has unique service ids", () => {
    const ids = cfg.servicesMap.services.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps heavy domains lowercase and unique", () => {
    const d = cfg.heavyDomains.domains;
    expect(d.every((x) => x === x.toLowerCase())).toBe(true);
    expect(new Set(d).size).toBe(d.length);
  });

  it("ConfigError names the file", () => {
    expect(new ConfigError("seeds", ["x"]).message).toContain("seeds");
  });
});
