import { describe, expect, it } from "vitest";
import { ArticleView, PacketView, RevisionView } from "@/engines/seo/contract";
import { TopicPacket } from "@/schemas/topic-packet";
import { ArticleDoc, ArticleRevisionDoc } from "@/schemas/writer/article";
import { firstArticle } from "../helpers/seo-fixture";

/** Tests may look at both sides; the source code may not. This is the early warning when upstream shapes change. */
describe("Engine 3 contract with Engines 1 and 2", () => {
  const f = firstArticle();

  it("the fixture is a real record by the upstream schemas", () => {
    expect(TopicPacket.safeParse(f.packet).success).toBe(true);
    expect(ArticleDoc.safeParse(f.article).success).toBe(true);
    expect(ArticleRevisionDoc.safeParse(f.revision).success).toBe(true);
  });

  it("Engine 3's views accept it", () => {
    expect(PacketView.safeParse(f.packet).success).toBe(true);
    expect(ArticleView.safeParse(f.article).success).toBe(true);
    expect(RevisionView.safeParse(f.revision).success).toBe(true);
  });

  it.each([
    ["packet", PacketView, TopicPacket],
    ["article", ArticleView, ArticleDoc],
    ["revision", RevisionView, ArticleRevisionDoc],
  ] as const)("every field Engine 3 reads from the %s still exists upstream", (_name, view, upstream) => {
    const known = Object.keys(upstream.shape);
    expect(Object.keys(view.shape).filter((k) => !known.includes(k))).toEqual([]);
  });
});
