import type { SeoDraft } from "@/schemas/seo/draft";
import type { DraftRequest, SeoDrafter } from "../ports";

const clip = (t: string, max: number) => (t.length <= max ? t : t.slice(0, t.lastIndexOf(" ", max - 1)).replace(/[,;:\s]+$/, ""));

/**
 * NOT a model: a deterministic stand-in built from the article itself. It exists so the whole pipeline can be run and
 * tested before a real model is connected (phase E3-4). Its titles and descriptions are plain copies, not good SEO writing.
 */
export function standinDraft(req: Pick<DraftRequest, "input" | "config">): SeoDraft {
  const { input, config } = req;
  const text = `${input.revision.title} ${input.revision.summary} ${input.packet.primaryKeyword} ${input.packet.secondaryKeywords.join(" ")}`.toLowerCase();
  const score = (tags: string[]) => tags.filter((t) => text.includes(t.replace(/-/g, " "))).length;
  const cats = config.taxonomy.categories;
  const cat = [...cats].sort((a, b) => score(b.tags) - score(a.tags))[0]!;
  const tags = cat.tags.filter((t) => text.includes(t.replace(/-/g, " ")));
  return {
    titleOptions: [clip(input.revision.title, config.rules.title.maxChars)],
    metaOptions: [clip(input.revision.summary, config.rules.metaDescription.maxChars)],
    slug: input.packet.primaryKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "post",
    categoryId: cat.id,
    tagIds: (tags.length ? tags : [cat.tags[0]!]).slice(0, 2),
    imageBrief: "Placeholder image brief (stand-in drafter).",
    suggestedAlt: "Placeholder alt text",
  };
}

export const standinDrafter: SeoDrafter = {
  id: "standin-v1",
  ready: true,
  async draft(req) {
    return { draft: standinDraft(req), meta: { models: ["standin"], tokens: { input: 0, output: 0 }, costUsd: 0 } };
  },
};

/** What production uses until a real model is connected: the pipeline sees `ready: false` and does nothing. */
export const notConnectedDrafter: SeoDrafter = {
  id: "not-connected",
  ready: false,
  async draft() {
    throw new Error("No model is connected to Engine 3 yet (phase E3-4).");
  },
};
