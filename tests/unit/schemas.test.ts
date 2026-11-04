import { describe, expect, it } from "vitest";
import { INDEXES } from "@/lib/db/indexes";
import { newId } from "@/lib/ids";
import { NOT_MEASURED, RuntimeSettings, TopicDoc, TopicPacket, TopicStatus } from "@/schemas";

const now = new Date();

describe("TopicDoc", () => {
  const base = {
    _id: newId("top"),
    siteId: "nafrok",
    displayKeyword: "erp for marble business",
    normKey: "business erp marble",
    type: "customer-question",
    sources: [{ kind: "seed", name: "seeds.json", seenAt: now }],
    status: "candidate",
    researchRunId: newId("run"),
    createdAt: now,
    updatedAt: now,
  };

  it("parses a minimal candidate and applies defaults", () => {
    const t = TopicDoc.parse(base);
    expect(t.evidence).toEqual([]);
    expect(t.timeSensitive).toBe(false);
  });

  it("accepts 'not measured' evidence but needs a source", () => {
    const ok = TopicDoc.safeParse({
      ...base,
      evidence: [
        { kind: "keyword_planner_range", value: NOT_MEASURED, source: "manual", retrievedAt: now },
      ],
    });
    const bad = TopicDoc.safeParse({
      ...base,
      evidence: [{ kind: "keyword_planner_range", value: NOT_MEASURED, retrievedAt: now }],
    });
    expect(ok.success).toBe(true);
    expect(bad.success).toBe(false);
  });

  it("rejects a topic with no source (provenance lock)", () => {
    expect(TopicDoc.safeParse({ ...base, sources: [] }).success).toBe(false);
  });

  it("includes label_failed in statuses", () => {
    expect(TopicStatus.options).toContain("label_failed");
  });
});

describe("TopicPacket", () => {
  const packet = {
    _id: newId("pkt"),
    packetVersion: 1,
    topicId: newId("top"),
    siteId: "nafrok",
    createdAt: now,
    models: ["gpt-6-luna"],
    ruleVersions: { thresholds: 1 },
    workingTitle: "t",
    description: "d",
    targetReader: "r",
    searchIntent: "commercial",
    funnelStage: "consideration",
    topicType: "evergreen",
    timeSensitive: false,
    primaryKeyword: "k",
    secondaryKeywords: [],
    relatedQuestions: [],
    mustCover: ["a"],
    mustAvoid: ["b"],
    outlineGaps: [],
    keyFacts: [],
    angle: "a",
    suggestedCTA: "c",
    sources: [],
    riskFlags: [],
    metrics: {
      volume: NOT_MEASURED,
      competitionProxy: {
        value: 0.5,
        method: "heavy domains in top 10",
        label: "proxy, not measured keyword difficulty",
      },
    },
    registryVerdict: { verdict: "OK", ruleId: "NONE", matchedTopicIds: [], similarity: null },
  };

  it("parses a structurally valid packet", () => {
    expect(TopicPacket.safeParse(packet).success).toBe(true);
  });

  it("rejects more than 8 secondary keywords", () => {
    const nine = Array.from({ length: 9 }, (_, i) => `k${i}`);
    expect(TopicPacket.safeParse({ ...packet, secondaryKeywords: nine }).success).toBe(false);
  });

  it("forces the proxy label so it can never read as real difficulty", () => {
    const bad = {
      ...packet,
      metrics: {
        ...packet.metrics,
        competitionProxy: { ...packet.metrics.competitionProxy, label: "difficulty" },
      },
    };
    expect(TopicPacket.safeParse(bad).success).toBe(false);
  });
});

describe("RuntimeSettings and indexes", () => {
  it("accepts unset (null) caps", () => {
    const s = {
      _id: "settings:nafrok",
      siteId: "nafrok",
      engine1Paused: true,
      monthlySpendCapUsd: null,
      weeklySerpCallCap: null,
      monthlySerpCallCap: null,
      updatedAt: now,
      updatedBy: "t",
    };
    expect(RuntimeSettings.safeParse(s).success).toBe(true);
  });

  it("declares the uniqueness the design relies on", () => {
    const names = (c: keyof typeof INDEXES) =>
      INDEXES[c].filter((i) => i.unique).map((i) => i.name);
    expect(names("topics")).toContain("uniq_site_normKey");
    expect(names("researchRuns")).toContain("uniq_site_runKey");
    expect(names("topicPackets")).toContain("uniq_topic_version");
  });

  it("has unique index names per collection", () => {
    for (const specs of Object.values(INDEXES)) {
      const n = specs.map((s) => s.name);
      expect(new Set(n).size).toBe(n.length);
    }
  });

  it("generates prefixed unique ids", () => {
    expect(newId("top").startsWith("top_")).toBe(true);
    expect(newId("top")).not.toBe(newId("top"));
  });
});
