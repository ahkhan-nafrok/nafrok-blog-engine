import type { SeoDraft } from "@/schemas/seo/draft";
import { OverrideField, type SeoOverrideDoc, type SeoPacketDoc } from "@/schemas/seo/store";
import { assemblePacket } from "./assemble/assemble";
import type { Overrides } from "./assemble/overrides";
import { loadSeoInput } from "./gate";
import { inputHash } from "./hash";
import type { SeoRunDeps } from "./run";
import { reserveSlug } from "./slugs";

/** What a person may change on the SEO screen. `null` or a blank value removes the override (the generated value returns). */
export type OverrideChanges = Partial<Record<OverrideField, string | string[] | null>>;

export type EditResult = { ok: true; packetId: string; warnings: string[]; changed: boolean } | { ok: false; problems: string[] };

const MAX_TEXT = 1000;
const MAX_ITEMS = 20;
const blank = (v: string | string[] | null | undefined) => v === null || v === undefined || (typeof v === "string" ? !v.trim() : v.every((x) => !x.trim()));

/** The model's own draft: stored on every new packet. Older packets lack it, so it is rebuilt from the packet as a fallback. */
function draftOf(p: SeoPacketDoc, config: SeoRunDeps["config"]): SeoDraft {
  if (p.modelDraft) return p.modelDraft;
  const suffix = config.publish.titleSuffix;
  const bare = suffix && p.titleTag.endsWith(suffix) ? p.titleTag.slice(0, -suffix.length) : p.titleTag;
  return {
    titleOptions: [bare],
    metaOptions: [p.metaDescription],
    slug: p.slug,
    categoryId: p.category,
    tagIds: p.tags.length ? p.tags : ["x"],
    imageBrief: p.imageSpec.brief,
    suggestedAlt: p.imageSpec.suggestedAlt,
  };
}

/**
 * Saves your SEO overrides (title, description, slug, keywords, category, tags, social text, related links) with NO model
 * call. Order: validate everything in code first, and save nothing if a hard rule fails; then store the overrides, claim
 * the slug, write a new immutable packet marked source "human", and point the state at it. The article is only read.
 * A run in progress for the same article makes this refuse ("busy"), so two writers never collide.
 */
export async function saveSeoOverrides(deps: SeoRunDeps, req: { articleId: string; changes: OverrideChanges; by?: string }): Promise<EditResult> {
  const siteId = deps.config.site.siteId;
  const problems: string[] = [];
  for (const [field, value] of Object.entries(req.changes)) {
    if (!OverrideField.safeParse(field).success) problems.push(`"${field}" cannot be changed here.`);
    else if (typeof value === "string" && value.length > MAX_TEXT) problems.push(`${field} is too long (${MAX_TEXT} characters at most).`);
    else if (Array.isArray(value) && (value.length > MAX_ITEMS || value.some((x) => x.length > MAX_TEXT))) problems.push(`${field} has too many or too long items.`);
  }
  if (problems.length) return { ok: false, problems };

  const gate = await loadSeoInput(deps.source, { articleId: req.articleId });
  if (!gate.ok) return { ok: false, problems: [`The article cannot be used right now (${gate.reason}). ${gate.detail}`] };
  const revision = gate.input.article.currentRevision;
  const prior = await deps.states.get(siteId, req.articleId);
  if (!prior || !(await deps.packets.findLatest(siteId, req.articleId, revision))) return { ok: false, problems: ["There is no SEO packet for this revision yet. Press \"Prepare SEO\" first, then edit it."] };
  if (prior.status !== "ready") return { ok: false, problems: [`SEO for this article is "${prior.status}". Press "Try again" first; edits are for a ready packet.`] };

  // Take the claim FIRST, so nothing below can change under us, then read everything again.
  const runId = `seo-edit-${req.articleId}-${deps.newId().slice(0, 8)}`;
  const claim = await deps.states.claim({ siteId, articleId: req.articleId, articleRevision: revision, runId, mode: "manual", now: deps.now() });
  if (claim !== "claimed") return { ok: false, problems: ["SEO for this article is being prepared right now. Wait for it to finish, then save again. Nothing was changed."] };

  let basePacketId = prior.currentPacketId;
  const release = (note: string) =>
    deps.states.finish({ siteId, articleId: req.articleId, runId, articleRevision: revision, now: deps.now(), status: "ready", ...(basePacketId ? { packetId: basePacketId } : {}), note: note.slice(0, 200) }).catch(() => "stale" as const);
  let slugMoved: { from: string | null } | null = null;
  let wrote: Array<SeoOverrideDoc["field"]> = [];
  const stored = await deps.overrides.list(siteId, req.articleId);
  const rollback = async () => {
    for (const f of wrote) {
      const old = stored.find((o) => o.field === f);
      if (old) await deps.overrides.set(old).catch(() => undefined);
      else await deps.overrides.remove(siteId, req.articleId, f).catch(() => undefined);
    }
    if (slugMoved?.from) await reserveSlug(deps.slugs, { siteId, articleId: req.articleId, slug: slugMoved.from, now: deps.now() }).catch(() => undefined);
  };
  const refuse = async (note: string, ...why: string[]): Promise<EditResult> => {
    await release(note);
    return { ok: false, problems: why };
  };

  try {
    const base = (await deps.packets.findLatest(siteId, req.articleId, revision))!;
    basePacketId = base._id;
    const merged: Overrides = Object.fromEntries(stored.map((o) => [o.field, o.value]));
    const toSet: Array<[OverrideField, string | string[]]> = [];
    const toRemove: OverrideField[] = [];
    for (const [field, value] of Object.entries(req.changes) as Array<[OverrideField, string | string[] | null | undefined]>) {
      if (value === undefined) continue;
      // An empty list of related links is a real choice ("none"); for every other field blank means "use the generated value".
      if (field === "relatedLinks" ? value === null : blank(value)) {
        delete merged[field];
        if (stored.some((o) => o.field === field)) toRemove.push(field);
      } else {
        const v = value as string | string[];
        const clean = Array.isArray(v) ? v.map((x) => x.trim()).filter(Boolean) : v.trim();
        merged[field] = clean;
        toSet.push([field, clean]);
      }
    }
    const canon = (o: Overrides) => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
    if (canon(Object.fromEntries(stored.map((o) => [o.field, o.value]))) === canon(merged)) {
      await release("no change");
      return { ok: true, packetId: base._id, warnings: [], changed: false };
    }

    const seoRevision = await deps.packets.nextSeoRevision(siteId, req.articleId, revision);
    const packetId = `seo_${deps.newId()}`;
    const wanted = typeof merged.slug === "string" ? merged.slug.trim() : "";
    const active = await deps.slugs.getActive(siteId, req.articleId);
    // Generated values come from the newest MODEL packet of this revision, so removing an override brings the generated value back.
    const origin = (await deps.packets.findLatestModel(siteId, req.articleId, revision)) ?? base;
    const draft = draftOf(origin, deps.config);
    const rows = new Map<string, Awaited<ReturnType<typeof deps.slugs.get>>>();
    for (const sl of new Set([wanted, base.slug, draft.slug.trim()].filter(Boolean))) rows.set(sl, await deps.slugs.get(siteId, sl));
    const result = assemblePacket(gate.input, draft, { models: [], tokens: { input: 0, output: 0 }, costUsd: 0 }, merged, deps.config, {
      packetId,
      seoRevision,
      inputHash: inputHash({ human: true, from: base._id, overrides: merged }),
      now: deps.now(),
      articleRevisionNow: revision,
      source: "human",
      slugState: (s) => {
        const row = rows.get(s);
        return !row ? "free" : row.articleId === req.articleId ? "mine" : "taken";
      },
      ...(active?.state === "frozen" ? { frozenSlug: active.slug } : {}),
    });
    if (result.status !== "ready") return await refuse("edit refused by checks", ...result.failures.map((f) => `${f.id}: ${f.message}`));

    // Order: slug, packet, overrides, state. Any failure puts the slug and the overrides back and keeps the previous packet current.
    const slug = await reserveSlug(deps.slugs, { siteId, articleId: req.articleId, slug: result.packet.slug, now: deps.now() });
    if (!slug.ok) return await refuse("slug refused", `The slug "${result.packet.slug}" cannot be used (${slug.reason}). Nothing was changed.`);
    if (slug.changed) slugMoved = { from: active?.slug ?? null };
    if ((await deps.packets.insert(result.packet)) === "duplicate") {
      await rollback();
      return await refuse("duplicate packet", "Another save happened at the same moment. Reload and try again. Nothing was changed.");
    }
    const now = deps.now();
    wrote = [...toSet.map(([f]) => f), ...toRemove];
    for (const [field, value] of toSet) await deps.overrides.set({ _id: `${siteId}:${req.articleId}:${field}`, siteId, articleId: req.articleId, field, value, setAtArticleRevision: revision, updatedAt: now });
    for (const field of toRemove) await deps.overrides.remove(siteId, req.articleId, field);
    const done = await deps.states.finish({ siteId, articleId: req.articleId, runId, articleRevision: revision, now: deps.now(), status: "ready", packetId, note: `edited by ${req.by ?? "admin"}` });
    if (done === "stale") return { ok: false, problems: ["The save lost its place (another run took over). Reload and check the page; your choices may not have been applied."] };
    return { ok: true, packetId, warnings: result.warnings, changed: true };
  } catch (e) {
    await rollback();
    await release("edit failed; previous packet kept");
    throw e;
  }
}
