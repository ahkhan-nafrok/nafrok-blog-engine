import type { SeoConfig } from "@/lib/config/engine-3";
import { seoConfigVersions } from "@/lib/config/engine-3";
import type { SeoDraft } from "@/schemas/seo/draft";
import { SeoPacketDoc, type PublishBlocker } from "@/schemas/seo/store";
import { ANALYSIS_VERSION, analyseArticle } from "../analyse/analyse";
import type { OtherPost } from "../analyse/reports";
import { contentStems, coverage } from "../analyse/text";
import type { SeoInput } from "../contract";
import { claimProblem, lengthProblem, looksInjected, metaLimits, slugProblem, titleLimits, type Failure } from "./checks";
import { buildJsonLd, jsonLdProblems } from "./jsonld";
import { effectiveInput, overrideList, overrideText, type Overrides } from "./overrides";
import { canonicalFor } from "./template";

export type SlugState = "free" | "mine" | "taken";

export type DraftMeta = { models: string[]; tokens: { input: number; output: number }; costUsd: number };

export type AssembleContext = {
  packetId: string;
  seoRevision: number;
  inputHash: string;
  now: Date;
  /** The article's currentRevision read just now (S11). */
  articleRevisionNow: number;
  /** "human" when you saved overrides on the SEO screen (no model involved). Defaults to "engine3". */
  source?: "engine3" | "human";
  /** Set once Engine 4 has published and frozen this article's slug: it can no longer change. */
  frozenSlug?: string;
  /** Whether the slug the packet will use is free, already this article's, or held by another article. Looked up by the caller. */
  slugState: (slug: string) => SlugState;
  others?: OtherPost[];
};

export type AssembleResult =
  | { status: "ready"; packet: SeoPacketDoc; warnings: string[]; failures: [] }
  | { status: "retry" | "held" | "stale"; warnings: string[]; failures: Failure[] };

const SOCIAL_TITLE_MAX = 90;
const SOCIAL_DESC_MAX = 200;
const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`);

/**
 * Engine 3, phase E3-2: turn a model draft plus the code analysis into one SEO packet, or say exactly why not.
 * Pure: no database, no clock, no model. Never changes the article. Your overrides win over the model.
 * status: "ready" (valid packet) | "retry" (the model can fix it) | "held" (needs a person) | "stale" (the article moved on).
 */
export function assemblePacket(input: SeoInput, draft: SeoDraft, meta: DraftMeta, overrides: Overrides, config: SeoConfig, ctx: AssembleContext): AssembleResult {
  const warnings: string[] = [];
  const failures: Failure[] = [];
  const fail = (id: string, message: string, retryable: boolean) => failures.push({ id, message, retryable });

  // S11: never build on an old revision.
  if (ctx.articleRevisionNow !== input.revision.revision) {
    return { status: "stale", warnings, failures: [{ id: "S11", message: `The article is now at revision ${ctx.articleRevisionNow}; this run used ${input.revision.revision}.`, retryable: false }] };
  }

  const eff = effectiveInput(input, overrides);
  const analysis = analyseArticle(eff, config, { now: ctx.now, others: ctx.others });
  const { rules, publish, taxonomy } = config;
  const article = { title: input.revision.title, summary: input.revision.summary, body: input.revision.bodyMarkdown };

  // S7: text from the model that tries to steer, carries markup or links.
  const modelText: [string, string][] = [
    ...draft.titleOptions.map((t): [string, string] => ["title option", t]),
    ...draft.metaOptions.map((t): [string, string] => ["description option", t]),
    ["slug", draft.slug],
    ["image brief", draft.imageBrief],
    ["alt text", draft.suggestedAlt],
  ];
  // Your own override text is checked too: it ends up in public tags and structured data.
  const ownText: [string, string | string[] | undefined][] = [
    ["title you set", overrides.titleTag],
    ["description you set", overrides.metaDescription],
    ["social title you set", overrides.socialTitle],
    ["social description you set", overrides.socialDescription],
    ["main keyword you set", overrides.primaryKeyword],
    ["secondary keywords you set", overrides.secondaryKeywords],
  ];
  // Held at once, on purpose: no more paid calls on text that looks like an attack. A person decides (regenerate or set the field).
  for (const [what, v] of ownText) for (const t of ([] as string[]).concat(v ?? [])) modelText.push([what, t]);
  for (const [what, t] of modelText) if (looksInjected(t)) fail("S7", `The ${what} contains markup, a link or an instruction.`, false);
  const altProblem = claimProblem(draft.suggestedAlt, article);
  if (altProblem) fail("S6", `Alt text: ${altProblem}.`, true);

  // S2 title.
  const [tMin, tMax] = titleLimits(rules);
  const suffixed = (t: string) => (publish.titleSuffix && t.length + publish.titleSuffix.length <= tMax && !t.endsWith(publish.titleSuffix) ? `${t}${publish.titleSuffix}` : t);
  const titleOverride = overrideText(overrides.titleTag);
  let titleTag = "";
  const passingTitles: string[] = [];
  if (titleOverride) {
    titleTag = titleOverride;
    const p = lengthProblem(titleOverride, tMin, tMax) ?? claimProblem(titleOverride, article);
    if (p) warnings.push(`Your title: ${p}.`);
  } else {
    const reasons: string[] = [];
    for (const raw of draft.titleOptions) {
      const t = suffixed(raw.trim());
      const p = lengthProblem(t, tMin, tMax) ?? claimProblem(raw, article);
      if (!p) passingTitles.push(raw.trim());
      else reasons.push(`"${raw}": ${p}`);
    }
    // Precision: the best passing title is the first one that carries every meaningful word of the main keyword.
    const kwStems = contentStems(eff.packet.primaryKeyword);
    const best = passingTitles.find((t) => kwStems.length > 0 && coverage(kwStems, t) === 1) ?? passingTitles[0];
    if (best) {
      passingTitles.splice(passingTitles.indexOf(best), 1);
      passingTitles.unshift(best);
      titleTag = suffixed(best);
    }
    if (!titleTag) fail("S2", `No title option passed. ${reasons.join("; ")}`, true);
  }

  // S3 meta description.
  const [mMin, mMax] = metaLimits(rules);
  const metaOverride = overrideText(overrides.metaDescription);
  let metaDescription = "";
  if (metaOverride) {
    metaDescription = metaOverride;
    const p = lengthProblem(metaOverride, mMin, mMax) ?? claimProblem(metaOverride, article);
    if (p) warnings.push(`Your description: ${p}.`);
  } else {
    const reasons: string[] = [];
    const okMeta: string[] = [];
    for (const raw of draft.metaOptions) {
      const t = raw.trim();
      const p = lengthProblem(t, mMin, mMax) ?? claimProblem(t, article);
      if (!p) okMeta.push(t);
      else reasons.push(`"${clip(t, 40)}": ${p}`);
    }
    const mk = contentStems(eff.packet.primaryKeyword);
    metaDescription = okMeta.find((t) => mk.length > 0 && coverage(mk, t) === 1) ?? okMeta[0] ?? "";
    if (!metaDescription) fail("S3", `No description option passed. ${reasons.join("; ")}`, true);
  }

  // S4 slug.
  const slugOverride = overrideText(overrides.slug);
  const slug = ctx.frozenSlug ?? slugOverride ?? draft.slug.trim();
  if (ctx.frozenSlug) {
    if (slugOverride && slugOverride !== ctx.frozenSlug) fail("S4", `The slug is frozen as "${ctx.frozenSlug}" and cannot change.`, false);
    else if (draft.slug.trim() !== ctx.frozenSlug) warnings.push(`The slug stays "${ctx.frozenSlug}": it was frozen when the post was published.`);
  }
  const sp = slugProblem(slug);
  if (sp) fail("S4", `Slug "${clip(slug, 40)}": ${sp}.`, !slugOverride);
  else {
    if (ctx.slugState(slug) === "taken") fail("S4", `Slug "${slug}" is already used by another article.`, !slugOverride);
    const kw = new Set(contentStems(eff.packet.primaryKeyword));
    if (kw.size && !contentStems(slug.replace(/-/g, " ")).some((s) => kw.has(s))) warnings.push(`The slug "${slug}" does not carry the main keyword.`);
  }

  // S5 taxonomy.
  const categoryOverride = overrideText(overrides.category);
  const categoryId = categoryOverride ?? draft.categoryId;
  const tagsOverride = overrideList(overrides.tags);
  const tagIds = [...new Set(tagsOverride ?? draft.tagIds.map((t) => t.trim()).filter(Boolean))];
  const category = taxonomy.categories.find((c) => c.id === categoryId);
  const known = new Set(taxonomy.categories.flatMap((c) => c.tags));
  if (!category) fail("S5", `Unknown category "${clip(categoryId, 40)}".`, !categoryOverride);
  const badTags = tagIds.filter((t) => !known.has(t));
  if (badTags.length) fail("S5", `Unknown tag(s): ${badTags.map((t) => clip(t, 30)).join(", ")}.`, !tagsOverride);
  if (!tagIds.length) fail("S5", "No tags.", !tagsOverride);
  if (tagIds.length > rules.maxTags) fail("S5", `${tagIds.length} tags; at most ${rules.maxTags} allowed.`, !tagsOverride);
  if (category && tagIds.length && !tagIds.some((t) => category.tags.includes(t))) warnings.push("None of the tags belong to the chosen category.");

  // Social fields (S10): built from the final title and description, so they cannot disagree.
  const socialTitle = clip(overrideText(overrides.socialTitle) ?? (publish.titleSuffix && titleTag.endsWith(publish.titleSuffix) ? titleTag.slice(0, -publish.titleSuffix.length) : titleTag), SOCIAL_TITLE_MAX);
  const socialDescription = clip(overrideText(overrides.socialDescription) ?? metaDescription, SOCIAL_DESC_MAX);

  // Related links: your list of ids wins, only ids that exist.
  let related = analysis.relatedLinks.map(({ id, title, url, status }) => ({ id, title, url, status }));
  // An empty list is a real choice here: "no related links".
  const wanted = Array.isArray(overrides.relatedLinks) ? [...new Set(overrides.relatedLinks.map((x) => x.trim()).filter(Boolean))] : overrideList(overrides.relatedLinks);
  if (wanted) {
    const byId = new Map(config.links.links.map((l) => [l.id, l]));
    const picked = wanted.filter((id) => byId.has(id));
    if (picked.length !== wanted.length) warnings.push("Some related link ids you chose do not exist and were left out.");
    related = picked.map((id) => {
      const l = byId.get(id)!;
      return { id, title: l.title, url: `${config.site.baseUrl.replace(/\/+$/, "")}${l.path}`, status: l.status };
    });
  }

  if (failures.length) return outcome(failures, warnings);

  // S8 structured data and S9 canonical. The address is derived a second way here (URL resolution), so S9 can really disagree.
  let canonicalUrl = "";
  let jsonLd: ReturnType<typeof buildJsonLd> = [];
  try {
    canonicalUrl = canonicalFor(config.site.baseUrl, publish.blogPath, slug);
    jsonLd = buildJsonLd({
      config,
      slug,
      headline: input.revision.title,
      description: metaDescription,
      categoryName: category!.name,
      keywords: [eff.packet.primaryKeyword, ...eff.packet.secondaryKeywords.filter((k) => k.trim())],
      wordCount: input.revision.wordCount,
      faq: analysis.faq,
    });
  } catch (e) {
    fail("S9", `The page address could not be built: ${e instanceof Error ? e.message : "unknown error"}`, false);
    return outcome(failures, warnings);
  }
  for (const p of jsonLdProblems(jsonLd)) fail("S8", p, false);
  const expected = new URL(`${publish.blogPath}/${slug}`, `${config.site.baseUrl.replace(/\/+$/, "")}/`).href;
  const pageId = (jsonLd[0]?.mainEntityOfPage as { "@id"?: string } | undefined)?.["@id"];
  const crumbs = (jsonLd[1]?.itemListElement as Array<{ item?: string }> | undefined) ?? [];
  if (canonicalUrl !== expected || pageId !== expected || crumbs.at(-1)?.item !== expected) fail("S9", "The canonical address, the structured data and the breadcrumb do not agree.", false);
  if (failures.length) return outcome(failures, warnings);

  const blockers: PublishBlocker[] = [];
  if (publish.imageRequired) blockers.push("image_missing");
  if (related.some((l) => l.status === "placeholder")) blockers.push("link_unverified");
  if (!publish.author.url) blockers.push("author_url_missing");
  if (!publish.publisher.logoUrl) blockers.push("publisher_logo_missing");
  if (input.revision.checks?.notes.some((n) => /PLACEHOLDER writing pack/i.test(n))) blockers.push("writing_pack_placeholder");

  const base = config.site.baseUrl.replace(/\/+$/, "");
  const candidate = {
    _id: ctx.packetId,
    siteId: input.article.siteId,
    articleId: input.article._id,
    topicId: input.article.topicId,
    articleRevision: input.revision.revision,
    packetVersion: input.article.packetVersion,
    seoRevision: ctx.seoRevision,
    source: ctx.source ?? ("engine3" as const),
    modelDraft: draft,
    inputHash: ctx.inputHash,
    titleTag,
    titleOptions: passingTitles,
    metaDescription,
    slug,
    canonicalUrl,
    robots: publish.robots,
    language: publish.language,
    openGraph: { title: socialTitle, description: socialDescription, type: "article", url: expected, siteName: publish.publisher.name },
    twitter: { title: socialTitle, description: socialDescription, card: "summary_large_image" },
    author: { type: publish.author.type, name: publish.author.name, ...(publish.author.jobTitle ? { jobTitle: publish.author.jobTitle } : {}), ...(publish.author.url ? { url: publish.author.url } : {}) },
    publisher: { name: publish.publisher.name, url: base, ...(publish.publisher.logoUrl ? { logoUrl: publish.publisher.logoUrl } : {}) },
    category: categoryId,
    tags: tagIds,
    jsonLd,
    imageSpec: { required: publish.imageRequired, brief: draft.imageBrief, suggestedAlt: draft.suggestedAlt, ratios: publish.imageRatios },
    keywords: { primary: eff.packet.primaryKeyword, secondary: eff.packet.secondaryKeywords },
    questions: analysis.questions.map((q) => ({ question: q.question, coverage: q.coverage })),
    faq: analysis.faq,
    relatedLinks: related,
    reports: analysis.reports,
    checks: { passed: true, failures: [], warnings },
    publishBlockers: blockers,
    ruleVersions: { ...seoConfigVersions(config), analysis: ANALYSIS_VERSION },
    models: meta.models,
    tokens: meta.tokens,
    costUsd: meta.costUsd,
    createdAt: ctx.now,
  };
  const parsed = SeoPacketDoc.safeParse(candidate);
  if (!parsed.success) {
    fail("S1", `The packet does not fit its schema: ${parsed.error.issues.slice(0, 4).map((i) => `${i.path.join(".")} (${i.code})`).join(", ")}.`, false);
    return outcome(failures, warnings);
  }
  return { status: "ready", packet: parsed.data, warnings, failures: [] };
}

function outcome(failures: Failure[], warnings: string[]): AssembleResult {
  return { status: failures.some((f) => !f.retryable) ? "held" : "retry", warnings, failures };
}
