import { describe, expect, it } from "vitest";
import {
  isNoiseHeading,
  isNonArticleSite,
  isUsableFact,
  promptHeadings,
  stripLeadingNumber,
  stripTrackingParams,
} from "@/engines/research/phase-b/clean";
import { pickPages } from "@/engines/research/phase-b/run";

describe("stripTrackingParams", () => {
  it("removes srsltid, utm and the fragment but keeps real parameters", () => {
    expect(stripTrackingParams("https://a.com/p/?srsltid=AY&utm_source=x&page=2#top")).toBe("https://a.com/p/?page=2");
  });
  it("leaves a clean URL and a non-URL unchanged", () => {
    expect(stripTrackingParams("https://a.com/p")).toBe("https://a.com/p");
    expect(stripTrackingParams("not a url")).toBe("not a url");
  });
});

describe("stripLeadingNumber", () => {
  it("removes list numbering", () => {
    expect(stripLeadingNumber("2. Can I use Tally alongside an ERP system?")).toBe("Can I use Tally alongside an ERP system?");
    expect(stripLeadingNumber("5) When should a business move?")).toBe("When should a business move?");
    expect(stripLeadingNumber("Q3: Why switch?")).toBe("Why switch?");
  });
  it("keeps numbers that are part of the title", () => {
    expect(stripLeadingNumber("5 ways to save")).toBe("5 ways to save");
    expect(stripLeadingNumber("2024 guide to ERP")).toBe("2024 guide to ERP");
  });
});

describe("promptHeadings", () => {
  it("cleans numbering, drops furniture and repeats, and caps", () => {
    const h = ["Introduction", "2. When Tally is Enough", "When Tally is enough", "FAQs", "Can You Use Both?", "Leave a Reply"].map((text) => ({
      level: 2 as const,
      text,
    }));
    expect(promptHeadings(h, 10)).toEqual(["When Tally is Enough", "Can You Use Both?"]);
    expect(promptHeadings(h, 1)).toEqual(["When Tally is Enough"]);
  });
  it("recognises noise headings", () => {
    expect(isNoiseHeading("Frequently Asked Questions")).toBe(true);
    expect(isNoiseHeading("When Tally is Enough")).toBe(false);
  });
});

describe("isUsableFact", () => {
  it("rejects bare lists, questions and fragments", () => {
    expect(isUsableFact("accounting, inventory, sales, purchasing")).toBe(false);
    expect(isUsableFact("Is TallyPrime an ERP?")).toBe(false);
    expect(isUsableFact("Tally Prime")).toBe(false);
  });
  it("accepts statements, including ones with commas", () => {
    expect(isUsableFact("Tally focuses on accounting and compliance")).toBe(true);
    expect(isUsableFact("ERP connects finance with inventory, HR, sales, and production")).toBe(true);
  });
});

describe("pickPages", () => {
  const item = (domain: string, path = "/") => ({ url: `https://${domain}${path}`, title: domain, domain, snippet: "" });
  const results = [item("youtube.com", "/watch"), item("a.com"), item("www.a.com", "/2"), item("nafrok.com"), item("b.in"), item("c.com", "/x.pdf"), item("d.com"), item("e.com"), item("f.com"), item("g.com")];
  it("skips video/social sites, our own site, repeats and files", () => {
    expect(pickPages(results, "https://nafrok.com").map((r) => r.domain)).toEqual(["a.com", "b.in", "d.com", "e.com", "f.com"]);
  });
  it("can return more candidates for backfill", () => {
    expect(pickPages(results, "https://nafrok.com", 8)).toHaveLength(6);
    expect(isNonArticleSite("youtube.com")).toBe(true);
  });
});