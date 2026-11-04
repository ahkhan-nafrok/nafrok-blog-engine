import { describe, expect, it } from "vitest";
import { applySettingsChanges, parseSettingsArgs } from "@/lib/db/settings";
import type { RuntimeSettings } from "@/schemas";

const current: RuntimeSettings = {
  _id: "settings:nafrok",
  siteId: "nafrok",
  engine1Paused: true,
  monthlySpendCapUsd: null,
  weeklySerpCallCap: 50,
  monthlySerpCallCap: null,
  updatedAt: new Date("2026-11-01T00:00:00Z"),
  updatedBy: "db:init",
};

describe("settings:set parsing", () => {
  it("parses numbers, booleans and null", () => {
    expect(parseSettingsArgs(["weeklySerpCallCap=300", "engine1Paused=false", "monthlySpendCapUsd=null"])).toEqual({
      weeklySerpCallCap: 300,
      engine1Paused: false,
      monthlySpendCapUsd: null,
    });
  });
  it("refuses unknown keys, bad values and bad shapes", () => {
    expect(() => parseSettingsArgs(["siteId=x"])).toThrowError(/Unknown setting/);
    expect(() => parseSettingsArgs(["engine1Paused=maybe"])).toThrowError(/true or false/);
    expect(() => parseSettingsArgs(["weeklySerpCallCap=abc"])).toThrowError(/number or null/);
    expect(() => parseSettingsArgs(["weeklySerpCallCap="])).toThrowError(/number or null/);
    expect(() => parseSettingsArgs(["weeklySerpCallCap"])).toThrowError(/key=value/);
  });
});

describe("applySettingsChanges", () => {
  const now = new Date("2026-11-04T00:00:00Z");
  it("applies changes and stamps who and when", () => {
    const next = applySettingsChanges(current, { weeklySerpCallCap: 300, monthlySerpCallCap: 2000 }, "settings:set", now);
    expect(next.weeklySerpCallCap).toBe(300);
    expect(next.monthlySerpCallCap).toBe(2000);
    expect(next.engine1Paused).toBe(true);
    expect(next.updatedBy).toBe("settings:set");
    expect(next.updatedAt).toEqual(now);
  });
  it("rejects invalid caps and empty changes", () => {
    expect(() => applySettingsChanges(current, { weeklySerpCallCap: 0 }, "x")).toThrow();
    expect(() => applySettingsChanges(current, { weeklySerpCallCap: 1.5 }, "x")).toThrow();
    expect(() => applySettingsChanges(current, {}, "x")).toThrowError(/No changes/);
  });
});