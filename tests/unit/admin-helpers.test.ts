import { describe, expect, it } from "vitest";
import { clip, formatWhen, percent, safeHttpUrl } from "@/lib/admin/format";
import {
  RESUMABLE_STATUSES,
  RUN_KEY_PATTERN,
  RUN_PRESETS,
  STALE_RUNNING_MS,
  isResumable,
  newManualRunKey,
  parsePreset,
} from "@/lib/admin/research-requests";
import { RunStatus } from "@/schemas";

const NOW = new Date("2026-11-13T10:00:00Z");

describe("research requests", () => {
  it("builds a sortable manual run key that matches the allowed pattern", () => {
    const k = newManualRunKey(new Date("2026-11-13T03:04:05Z"), "a1b2");
    expect(k).toBe("manual-20261113030405-a1b2");
    expect(RUN_KEY_PATTERN.test(k)).toBe(true);
    expect(RUN_KEY_PATTERN.test(newManualRunKey(NOW, "../../x;"))).toBe(true);
  });

  it("rejects run keys that could carry markup or be absurdly long", () => {
    for (const bad of ["", "a b", "a/b", "<script>", "x".repeat(81), "k\n1"]) expect(RUN_KEY_PATTERN.test(bad)).toBe(false);
    expect(RUN_KEY_PATTERN.test("weekly-2026-W46")).toBe(true);
  });

  it("only knows the two presets", () => {
    expect(parsePreset("full")).toBe("full");
    expect(parsePreset("small")).toBe("small");
    expect(parsePreset("huge")).toBeNull();
    expect(parsePreset(undefined)).toBeNull();
    expect(RUN_PRESETS.small).toEqual({ maxSeeds: 3, evidenceTopN: 6, shortlistSize: 4 });
    expect(RUN_PRESETS.full).toEqual({});
  });

  it("offers a resume for every unfinished status and for none that finished", () => {
    for (const status of RunStatus.options) {
      const resumable = isResumable({ status, startedAt: NOW }, NOW);
      if (status === "completed" || status === "completed_with_errors" || status === "running") expect(resumable, status).toBe(false);
      else expect(resumable, status).toBe(true);
    }
    expect(RESUMABLE_STATUSES).not.toContain("completed");
  });

  it("treats a run stuck in 'running' as resumable only after the stale window", () => {
    expect(isResumable({ status: "running", startedAt: new Date(NOW.getTime() - STALE_RUNNING_MS + 1000) }, NOW)).toBe(false);
    expect(isResumable({ status: "running", startedAt: new Date(NOW.getTime() - STALE_RUNNING_MS - 1000) }, NOW)).toBe(true);
  });
});

describe("format helpers", () => {
  it("links only http and https", () => {
    expect(safeHttpUrl("https://nafrok.com/a?b=1")).toBe("https://nafrok.com/a?b=1");
    expect(safeHttpUrl("http://example.com")).toBe("http://example.com/");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x.com", "not a url", "", undefined, null]) {
      expect(safeHttpUrl(bad as string | undefined)).toBeNull();
    }
  });
  it("clips long text and formats times and fractions", () => {
    expect(clip("abcdef", 4)).toBe("abc…");
    expect(clip("abc", 4)).toBe("abc");
    expect(percent(0.456)).toBe("46%");
    expect(formatWhen(null)).toBe("-");
    expect(formatWhen(new Date("2026-11-13T00:00:00Z"))).toContain("2026");
  });
});
