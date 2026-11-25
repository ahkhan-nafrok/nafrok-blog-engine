import { describe, expect, it } from "vitest";
import { needsExtraCare, packetProblems, parseCta } from "@/engines/writer/contract";
import { TopicPacket } from "@/schemas/topic-packet";
import { loadPacketFixture } from "../helpers/packet-fixture";

/**
 * Contract test (file 04, section 3.1 rule 5). The fixture is a REAL packet made by Engine 1. If Engine 1 ever changes
 * the packet shape, this file fails first, before Engine 2 meets a surprise in production.
 */
describe("Engine 1 packet contract", () => {
  const packet = loadPacketFixture("sales-pipeline-template");

  it("parses with the shared TopicPacket schema and keeps its dates as Dates", () => {
    expect(TopicPacket.safeParse(packet).success).toBe(true);
    expect(packet.createdAt).toBeInstanceOf(Date);
    expect(packet.keyFacts[0]!.retrievedAt).toBeInstanceOf(Date);
    expect(packet.sources[0]!.retrievedAt).toBeInstanceOf(Date);
  });

  it("carries every field the writer relies on", () => {
    expect(packet.packetVersion).toBeGreaterThan(0);
    expect(packet.topicId).toMatch(/^top_/);
    expect(packet.workingTitle.length).toBeGreaterThan(0);
    expect(packet.description.length).toBeGreaterThan(40);
    expect(packet.primaryKeyword).toBe("Sales pipeline template");
    expect(packet.mustCover.length).toBeGreaterThanOrEqual(5);
    expect(packet.mustAvoid.length).toBeGreaterThanOrEqual(1);
    expect(packet.searchIntent).toBe("transactional");
    expect(packet.metrics.volume).toBe("not measured");
    expect(Array.isArray(packet.keyFacts)).toBe(true);
    expect(Array.isArray(packet.riskFlags)).toBe(true);
  });

  it("is usable by the writer", () => {
    expect(packetProblems(packet)).toEqual([]);
    expect(needsExtraCare(packet)).toBe(false);
  });

  it("has a call to action the writer can split into sentence, service and page", () => {
    expect(parseCta(packet.suggestedCTA)).toEqual({
      text: "Talk to NAFROK about mapping your adapted template into a CRM pipeline that fits your team's sales process.",
      serviceName: "CRM pipelines",
      url: "https://nafrok.com/services/crm-pipelines",
    });
  });
});

describe("parseCta", () => {
  it("handles a sentence that itself contains punctuation", () => {
    expect(parseCta("Talk to us about ERP. Today. (ERP systems, https://nafrok.com/services/erp-systems)")).toEqual({
      text: "Talk to us about ERP. Today.", serviceName: "ERP systems", url: "https://nafrok.com/services/erp-systems",
    });
  });
  it("returns null for anything that is not sentence + (service, url)", () => {
    for (const bad of ["Talk to us", "Talk to us (ERP systems)", "Talk to us (ERP, not-a-url)", "(ERP, https://nafrok.com/x)", ""]) {
      expect(parseCta(bad), bad).toBeNull();
    }
  });
});

describe("packetProblems", () => {
  const base = loadPacketFixture("sales-pipeline-template");
  it("names each problem", () => {
    expect(packetProblems({ ...base, mustCover: [] })).toEqual(["mustCover has 0 items (expected 1 to 12)"]);
    expect(packetProblems({ ...base, mustAvoid: [] })).toEqual(["mustAvoid is empty"]);
    expect(packetProblems({ ...base, description: "short" })).toEqual(["description is too short to brief a writer"]);
    expect(packetProblems({ ...base, suggestedCTA: "Call us" })).toEqual(["suggestedCTA is not in the form: sentence. (Service, https://url)"]);
  });
  it("flags topics that need extra care", () => {
    expect(needsExtraCare({ ...base, riskFlags: ["thin_evidence"] })).toBe(true);
    expect(needsExtraCare({ ...base, riskFlags: ["regulatory"] })).toBe(true);
    expect(needsExtraCare({ ...base, riskFlags: ["time_sensitive"] })).toBe(false);
  });
});
