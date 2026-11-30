import { describe, expect, it } from "vitest";
import { plannedUnits, wordRange } from "@/engines/writer/length";
import { buildPackText, checkPackSize, PackTooLargeError } from "@/engines/writer/pack/pack";
import { countWords, estimateTokens } from "@/engines/writer/text";
import { buildWriterConfig, loadWriterConfig, WriterConfigError, writerConfigVersions } from "@/lib/config/engine-2";
import { Intent } from "@/schemas/common";
import { WriterLimits, WriterPack, WriterRules, workflowStepWorstCaseSeconds } from "@/schemas/writer/config";
import { MAX_SECTIONS } from "@/schemas/writer/outline";
import limitsJson from "../../config/engine-2/limits.json";
import packJson from "../../config/engine-2/pack.json";
import rulesJson from "../../config/engine-2/rules.json";
import siteJson from "../../config/shared/site.json";

const raw = () => structuredClone({ site: siteJson, limits: limitsJson, rules: rulesJson, pack: packJson });
const fails = (fn: () => unknown, file: string, text: RegExp) => {
  try { fn(); } catch (e) {
    expect(e).toBeInstanceOf(WriterConfigError);
    expect((e as WriterConfigError).file).toContain(file);
    expect((e as WriterConfigError).message).toMatch(text);
    return;
  }
  throw new Error("expected the config to be rejected");
};

describe("Engine 2 config files", () => {
  const c = loadWriterConfig();

  it("loads, validates and reports its versions", () => {
    expect(writerConfigVersions(c)).toEqual({ writerLimits: 2, writerRules: 1, writerPack: 1 });
    expect(c.site.siteId).toBe("nafrok");
    expect(c.pack.status).toBe("placeholder");
  });

  it("keeps the whole worst-case model step inside the host time limit", () => {
    expect(workflowStepWorstCaseSeconds(c.limits)).toBe(214);
    expect(workflowStepWorstCaseSeconds(c.limits)).toBeLessThanOrEqual(c.limits.step.maxSeconds * 0.9);
  });

  it("fits the pack, the reserve and the ceilings together", () => {
    expect(c.packTokens).toBeLessThanOrEqual(c.limits.pack.maxTokens);
    for (const k of ["e2_outline", "e2_draft"] as const) {
      expect(c.limits.pack.maxTokens + c.limits.inputReserveTokens).toBeLessThanOrEqual(c.limits.modelCalls[k].maxInputTokens);
    }
  });

  it("stays inside what the outline schema allows", () => {
    expect(c.rules.outline.maxSections).toBeLessThanOrEqual(MAX_SECTIONS);
    expect(c.rules.outline.sectionWordsMax).toBeLessThanOrEqual(900);
    expect(c.rules.outline.sectionWordsMin).toBeGreaterThanOrEqual(40);
  });

  it("puts no URL in the pack: the model never writes URLs, code adds them", () => {
    expect(buildPackText(c.pack)).not.toMatch(/https?:\/\//);
  });
});

describe("word ranges", () => {
  const { rules } = loadWriterConfig();
  it("derives the range from search intent", () => {
    expect(wordRange(rules, "transactional")).toEqual({ min: 900, target: 1100, max: 1300 });
    expect(wordRange(rules, "informational")).toEqual({ min: 1300, target: 1600, max: 1900 });
  });
  it("treats auto as standard and scales short and long", () => {
    expect(wordRange(rules, "commercial", "auto")).toEqual(wordRange(rules, "commercial", "standard"));
    expect(wordRange(rules, "transactional", "short")).toEqual({ min: 675, target: 825, max: 975 });
    expect(wordRange(rules, "transactional", "long")).toEqual({ min: 1125, target: 1375, max: 1625 });
  });
  it("is ordered for every intent and mode", () => {
    for (const intent of Intent.options) {
      for (const mode of ["short", "standard", "long"] as const) {
        const r = wordRange(rules, intent, mode);
        expect(r.min).toBeLessThanOrEqual(r.target);
        expect(r.target).toBeLessThanOrEqual(r.max);
      }
      expect(wordRange(rules, intent, "short").target).toBeLessThan(wordRange(rules, intent, "standard").target);
      expect(wordRange(rules, intent, "standard").target).toBeLessThan(wordRange(rules, intent, "long").target);
    }
  });
  it("plans about one draft call per 450 words, never fewer than two", () => {
    expect(plannedUnits(1600, 450)).toBe(4);
    expect(plannedUnits(1100, 450)).toBe(2);
    expect(plannedUnits(500, 450)).toBe(2);
    expect(plannedUnits(1900, 450)).toBe(4);
  });
});

describe("text helpers", () => {
  it("counts the words a reader sees, not the markdown", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("One two three.")).toBe(3);
    expect(countWords("## Heading here\n\nBody text.")).toBe(4);
    expect(countWords("- first item\n- second item")).toBe(4);
    expect(countWords("See [the guide](https://example.com/a/b) now")).toBe(4);
    expect(countWords("Visit https://example.com/long/path today")).toBe(2);
    expect(countWords("| Stage | Owner |\n|---|---|\n| New | Asha |")).toBe(4);
    expect(countWords("Before\n```\ncode block words\n```\nafter")).toBe(2);
    expect(countWords("It costs ₹1,00,000 per year.")).toBe(5);
  });
  it("estimates tokens high for English", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("x".repeat(350))).toBe(100);
  });
});

describe("writing pack", () => {
  const pack = loadWriterConfig().pack;
  it("makes the same text every time, so the provider can reuse its cached prefix", () => {
    expect(buildPackText(pack)).toBe(buildPackText(structuredClone(pack)));
    expect(buildPackText(pack)).toMatch(/^VOICE:\n- /);
    expect(buildPackText(pack)).toMatch(/NEVER CLAIM:/);
    expect(buildPackText(pack)).toMatch(/SAMPLE placeholder-register/);
  });
  it("changes when a rule changes", () => {
    const edited = structuredClone(pack);
    edited.theme.voice[0] = "A different first rule for the voice.";
    expect(buildPackText(edited)).not.toBe(buildPackText(pack));
  });
  it("rejects an oversized pack before anything is sent", () => {
    const big = structuredClone(pack);
    big.neverSay = Array.from({ length: 40 }, (_, i) => `phrase ${i} ` + "x".repeat(100));
    big.samples = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, note: "note about the sample", text: "word ".repeat(480) }));
    expect(() => checkPackSize(big, 4000)).toThrow(PackTooLargeError);
    fails(() => buildWriterConfig({ ...raw(), pack: big }), "pack.json", /about \d+ tokens; the ceiling is 4000/);
  });
  it("is strict about shape", () => {
    expect(WriterPack.safeParse({ ...packJson, extra: 1 }).success).toBe(false);
    expect(WriterPack.safeParse({ ...packJson, status: "draft" }).success).toBe(false);
    expect(WriterPack.safeParse({ ...packJson, samples: Array(6).fill(packJson.samples[0]) }).success).toBe(false);
    expect(WriterPack.safeParse({ ...packJson, brandFacts: { ...packJson.brandFacts, forbiddenClaims: [] } }).success).toBe(false);
  });
});

describe("limits are refused when they would break a step", () => {
  it("rejects a request timeout that could push one step past the host limit", () => {
    const r = raw(); r.limits.requestTimeoutMs = 140_000;
    fails(() => buildWriterConfig(r), "limits.json", /over 90% of step\.maxSeconds/);
  });
  it("rejects a pack ceiling that leaves no room for the prompt", () => {
    const r = raw(); r.limits.pack.maxTokens = 6000;
    fails(() => buildWriterConfig(r), "limits.json", /exceeds e2_draft\.maxInputTokens/);
  });
  it("rejects a typo in a key and an inverted retry delay", () => {
    expect(WriterLimits.safeParse({ ...limitsJson, requestTimeout: 1 }).success).toBe(false);
    const r = raw(); r.limits.retries = { maxAttempts: 2, baseDelayMs: 30000, maxDelayMs: 20000 };
    fails(() => buildWriterConfig(r), "limits.json", /baseDelayMs cannot exceed maxDelayMs/);
  });
  it("allows at most three attempts and a unit size between 250 and 700 words", () => {
    expect(WriterLimits.safeParse({ ...limitsJson, retries: { ...limitsJson.retries, maxAttempts: 4 } }).success).toBe(false);
    expect(WriterLimits.safeParse({ ...limitsJson, draft: { ...limitsJson.draft, unitTargetWords: 900 } }).success).toBe(false);
  });
});

describe("rules are refused when they contradict themselves", () => {
  it("needs min <= target <= max for every intent", () => {
    const r = raw(); r.rules.lengthRanges.commercial = { min: 1800, target: 1450, max: 1700 };
    fails(() => buildWriterConfig(r), "rules.json", /commercial: min <= target <= max/);
  });
  it("keeps short below 1, standard exactly 1 and long above 1", () => {
    expect(WriterRules.safeParse({ ...rulesJson, lengthModes: { short: 1.2, standard: 1, long: 1.25 } }).success).toBe(false);
    expect(WriterRules.safeParse({ ...rulesJson, lengthModes: { short: 0.75, standard: 1.1, long: 1.25 } }).success).toBe(false);
  });
  it("wants banned phrases in lower case, without duplicates", () => {
    expect(WriterRules.safeParse({ ...rulesJson, bannedPhrases: [...rulesJson.bannedPhrases, "World-Class"] }).success).toBe(false);
    expect(WriterRules.safeParse({ ...rulesJson, bannedPhrases: [...rulesJson.bannedPhrases, "world-class"] }).success).toBe(false);
  });
  it("matches 'guaranteed results' but not an honest 'no guarantee'", () => {
    const hit = (t: string) => rulesJson.bannedPhrases.some((p) => t.toLowerCase().includes(p));
    expect(hit("We offer Guaranteed Results for every client.")).toBe(true);
    expect(hit("There is no guarantee that a CRM will fix your process.")).toBe(false);
  });
});
