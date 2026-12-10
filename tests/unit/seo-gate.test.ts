import { describe, expect, it } from "vitest";
import { loadSeoInput } from "@/engines/seo/gate";
import { memorySource } from "../helpers/seo-fixture";

const run = (change: (d: ReturnType<typeof memorySource>["data"]) => void = () => undefined, expectedRevision?: number) => {
  const s = memorySource();
  const articleId = s.data.article._id;
  change(s.data);
  return loadSeoInput(s, { articleId, ...(expectedRevision === undefined ? {} : { expectedRevision }) });
};
const reason = async (p: ReturnType<typeof run>) => {
  const r = await p;
  return r.ok ? "ok" : r.reason;
};

describe("Engine 3 gate", () => {
  it("accepts a drafted article, with or without a matching event revision", async () => {
    expect(await reason(run())).toBe("ok");
    expect(await reason(run(undefined, 1))).toBe("ok");
  });

  it.each(["held", "writing", "failed", "published"])("does not process a %s article", async (status) => {
    expect(await reason(run((d) => (d.article.status = status)))).toBe("not_drafted");
  });

  it("ignores an event for another revision", async () => {
    expect(await reason(run((d) => (d.article.currentRevision = 2), 1))).toBe("stale_revision");
  });

  it("reads the revision the article points at, never a newer orphan row", async () => {
    const s = memorySource();
    const asked: number[] = [];
    const spy = { ...s, getRevision: async (id: string, n: number) => (asked.push(n), s.getRevision(id, n)) };
    await loadSeoInput(spy, { articleId: s.data.article._id });
    expect(asked).toEqual([1]);
  });

  it("reports what is missing", async () => {
    expect(await reason(loadSeoInput(memorySource(), { articleId: "art_unknown" }))).toBe("article_not_found");
    expect(await reason(run((d) => (d.revision.revision = 7)))).toBe("revision_missing");
    expect(await reason(run((d) => (d.packet.packetVersion = 2)))).toBe("packet_missing");
  });

  it("refuses a record that no longer matches the contract, without echoing its text", async () => {
    const r = await run((d) => {
      d.packet.primaryKeyword = 42;
      d.packet.targetReader = "SECRET TEXT";
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("contract_mismatch");
      expect(r.detail).toContain("primaryKeyword");
      expect(r.detail).not.toContain("SECRET");
    }
  });
});
