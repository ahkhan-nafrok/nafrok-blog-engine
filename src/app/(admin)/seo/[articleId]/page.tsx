import Link from "next/link";
import { notFound } from "next/navigation";
import { loadSeoInput } from "@/engines/seo/gate";
import { formatWhen } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { makeSeoDeps } from "@/lib/seo-deps";
import type { SeoOverrideDoc, SeoPacketDoc, SeoStateDoc } from "@/schemas/seo/store";
import { Badge, Card, NoticeBanner, Stat, buttonClass } from "../../components";
import { requestSeoAction } from "../actions";
import { seoNoticeFor } from "../notices";
import { CopyButton } from "./CopyButton";
import { OverrideForm, type FormModel } from "./OverrideForm";

export const dynamic = "force-dynamic";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;
const PACKET_ID = /^seo_[0-9a-f-]{36}$/;
const TONE = { preparing: "info", ready: "ok", held: "warn", failed: "error" } as const;
const SEVERITY = { action: "error", warn: "warn", info: "neutral" } as const;

const BLOCKER: Record<SeoPacketDoc["publishBlockers"][number], string> = {
  image_missing: "No image yet. Every post needs one (upload and Cloudinary arrive with Engine 4).",
  link_unverified: "A related link is still a placeholder: the target page is not live or verified.",
  author_url_missing: "The author profile link is not set in the publish config.",
  publisher_logo_missing: "No publisher logo address is set in the publish config yet.",
  writing_pack_placeholder: "The article was written with the placeholder writing pack, so voice and brand facts are not yours yet.",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-[11rem_1fr]">
      <dt className="text-xs uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-neutral-900">{children}</dd>
    </div>
  );
}

const Mono = ({ children }: { children: React.ReactNode }) => <span className="break-all font-mono text-xs">{children}</span>;

function Pre({ text }: { text: string }) {
  return <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md bg-neutral-50 p-3 text-xs text-neutral-800">{text}</pre>;
}

function Request({ articleId, kind, label }: { articleId: string; kind: string; label: string }) {
  return (
    <form action={requestSeoAction} className="inline">
      <input type="hidden" name="articleId" value={articleId} />
      <input type="hidden" name="kind" value={kind} />
      <button className={buttonClass.secondary}>{label}</button>
    </form>
  );
}

/** SERP-style preview: what a search result will look like, with the length of each part. */
function Preview({ p, min, max, mMin, mMax }: { p: SeoPacketDoc; min: number; max: number; mMin: number; mMax: number }) {
  const ok = (n: number, a: number, b: number) => (n >= a && n <= b ? "text-emerald-700" : "text-amber-700");
  return (
    <div className="rounded-lg border border-neutral-200 p-4">
      <div className="break-all text-xs text-neutral-600">{p.canonicalUrl}</div>
      <div className="mt-1 break-words text-lg text-blue-800">{p.titleTag}</div>
      <div className="mt-1 break-words text-sm text-neutral-700">{p.metaDescription}</div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs">
        <span className={ok(p.titleTag.length, min, max)}>title {p.titleTag.length} characters (guideline {min} to {max})</span>
        <span className={ok(p.metaDescription.length, mMin, mMax)}>description {p.metaDescription.length} characters (guideline {mMin} to {mMax})</span>
      </div>
    </div>
  );
}

export default async function SeoDetailPage({ params, searchParams }: { params: Promise<{ articleId: string }>; searchParams: Promise<{ r?: string; p?: string }> }) {
  await requireAdmin();
  const { articleId } = await params;
  const { r, p: wantedPacket } = await searchParams;
  if (!ARTICLE_ID.test(articleId)) notFound();

  let data: {
    gate: Awaited<ReturnType<typeof loadSeoInput>>;
    state: SeoStateDoc | null;
    packets: SeoPacketDoc[];
    modelPackets: Map<number, SeoPacketDoc | null>;
    overrides: SeoOverrideDoc[];
    config: Awaited<ReturnType<typeof makeSeoDeps>>["config"];
    modelReady: boolean;
  } | null = null;
  try {
    const deps = await makeSeoDeps();
    const siteId = deps.config.site.siteId;
    const [gate, state, packets, overrides] = await Promise.all([
      loadSeoInput(deps.source, { articleId }),
      deps.states.get(siteId, articleId),
      deps.packets.listForArticle(siteId, articleId, 30),
      deps.overrides.list(siteId, articleId),
    ]);
    const revisions = [...new Set(packets.map((x) => x.articleRevision))];
    const modelPackets = new Map(await Promise.all(revisions.map(async (rv) => [rv, await deps.packets.findLatestModel(siteId, articleId, rv)] as const)));
    data = { gate, state, packets, modelPackets, overrides, config: deps.config, modelReady: deps.drafter.ready };
  } catch (err) {
    console.error("seo detail: could not load:", err instanceof Error ? err.message : "unknown error");
  }
  if (!data) {
    return (
      <Card>
        <p className="text-sm text-red-700">The SEO data could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.</p>
      </Card>
    );
  }
  const { gate, state, packets, modelPackets, overrides, config, modelReady } = data;
  if (!gate.ok && gate.reason === "article_not_found") notFound();

  const packet = (wantedPacket && PACKET_ID.test(wantedPacket) ? packets.find((x) => x._id === wantedPacket) : undefined) ?? packets.find((x) => x._id === state?.currentPacketId) ?? packets[0] ?? null;
  const isCurrent = !!packet && packet._id === state?.currentPacketId;
  const articleRev = gate.ok ? gate.input.article.currentRevision : null;
  const stale = !!packet && articleRev !== null && packet.articleRevision < articleRev;
  const mine = Object.fromEntries(overrides.map((o) => [o.field, o.value]));
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
  const model = (packet && modelPackets.get(packet.articleRevision)) || packet;
  const draft = model?.modelDraft;

  const formModel: FormModel | null =
    packet && gate.ok
      ? {
          articleId,
          mine: {
            titleTag: str(mine.titleTag), metaDescription: str(mine.metaDescription), slug: str(mine.slug), primaryKeyword: str(mine.primaryKeyword),
            secondaryKeywords: arr(mine.secondaryKeywords).join("\n"), category: str(mine.category), tags: arr(mine.tags), socialTitle: str(mine.socialTitle),
            socialDescription: str(mine.socialDescription), relatedMode: Array.isArray(mine.relatedLinks) ? "custom" : "generated", relatedLinks: arr(mine.relatedLinks),
          },
          generated: {
            titleTag: draft?.titleOptions[0] ?? model?.titleTag ?? "", metaDescription: draft?.metaOptions[0] ?? model?.metaDescription ?? "", slug: draft?.slug ?? model?.slug ?? "", primaryKeyword: gate.input.packet.primaryKeyword,
            secondaryKeywords: gate.input.packet.secondaryKeywords.join(", "), category: draft?.categoryId ?? model?.category ?? "", socialTitle: model?.openGraph.title ?? "", socialDescription: model?.openGraph.description ?? "",
          },
          limits: { titleMin: config.rules.title.minChars, titleMax: config.rules.title.maxChars, metaMin: config.rules.metaDescription.minChars, metaMax: config.rules.metaDescription.maxChars, maxTags: config.rules.maxTags },
          categories: config.taxonomy.categories,
          links: config.links.links.map((l) => ({ id: l.id, title: l.title, status: l.status })),
        }
      : null;

  const jsonLdText = packet ? JSON.stringify(packet.jsonLd, null, 2) : "";
  // "<" is written as \u003c inside the script text, so a title containing "</script>" cannot break out of the tag when pasted into HTML.
  const scriptTag = packet ? packet.jsonLd.map((b) => `<script type="application/ld+json">\n${JSON.stringify(b, null, 2).replace(/</g, "\\u003c")}\n</script>`).join("\n") : "";
  const title = gate.ok ? gate.input.revision.title : articleId;

  return (
    <div className="space-y-8">
      <div>
        <Link href="/seo" className="text-sm text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
          All SEO
        </Link>
        <h1 className="mt-2 break-words text-xl font-semibold tracking-tight">{title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {state ? <Badge tone={TONE[state.status]}>{state.status}</Badge> : <Badge>no SEO yet</Badge>}
          {stale ? <Badge tone="warn">this version is for article revision {packet?.articleRevision}; the article is now on {articleRev}</Badge> : null}
          {packet ? <Badge tone="info">SEO version {packet.seoRevision} · {packet.source === "human" ? "edited by you" : "generated"}</Badge> : null}
          {packet && !isCurrent ? <Badge tone="warn">older version</Badge> : null}
          <Link href={`/articles/${articleId}`} className="text-sm text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
            open the article
          </Link>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {!state || stale ? <Request articleId={articleId} kind="prepare" label="Prepare SEO" /> : null}
          {state && (state.status === "failed" || state.status === "held") ? <Request articleId={articleId} kind="retry" label="Try again" /> : null}
          {state?.status === "ready" ? <Request articleId={articleId} kind="regenerate" label="Regenerate with the model" /> : null}
        </div>
      </div>
      <NoticeBanner notice={seoNoticeFor(r)} />
      {!modelReady ? <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">No model is connected yet, so Prepare, Try again and Regenerate will be skipped. Editing the existing SEO version below works.</div> : null}
      {!gate.ok ? <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">The article cannot be read for SEO right now: {gate.detail}</div> : null}

      {state?.failure ? (
        <Card title="Stopped">
          <p className="break-words text-sm text-neutral-800">
            <span className="font-medium">{state.failure.kind}</span>: {state.failure.reason} <span className="text-xs text-neutral-500">({formatWhen(state.failure.at)})</span>
          </p>
        </Card>
      ) : null}

      {!packet ? (
        <Card>
          <p className="text-sm text-neutral-600">No SEO version exists for this article yet.</p>
        </Card>
      ) : (
        <>
          <Card title="How it will look in search">
            <Preview p={packet} min={config.rules.title.minChars} max={config.rules.title.maxChars} mMin={config.rules.metaDescription.minChars} mMax={config.rules.metaDescription.maxChars} />
            {packet.checks.warnings.length ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-900">
                {packet.checks.warnings.map((w, i) => (
                  <li key={i} className="break-words">{w}</li>
                ))}
              </ul>
            ) : null}
          </Card>

          <Card title={`Before this can be published (${packet.publishBlockers.length})`}>
            {packet.publishBlockers.length === 0 ? (
              <p className="text-sm text-emerald-800">Nothing in the SEO packet blocks publishing.</p>
            ) : (
              <ul className="space-y-2">
                {packet.publishBlockers.map((b) => (
                  <li key={b} className="text-sm text-neutral-800">
                    <Badge tone="warn">{b.replace(/_/g, " ")}</Badge> <span className="break-words">{BLOCKER[b]}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-neutral-500">Engine 4 will refuse to publish while any of these remain.</p>
          </Card>

          <Card title={`Suggestions to improve the post (${packet.reports.length})`}>
            {packet.reports.length === 0 ? (
              <p className="text-sm text-neutral-600">None.</p>
            ) : (
              <ul className="space-y-3">
                {[...packet.reports].sort((a, b) => ["action", "warn", "info"].indexOf(a.severity) - ["action", "warn", "info"].indexOf(b.severity)).map((x) => (
                  <li key={x.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY[x.severity]}>{x.severity === "action" ? "do before publishing" : x.severity === "warn" ? "worth a look" : "for the record"}</Badge>
                      <span className="font-mono text-xs text-neutral-500">{x.id}</span>
                    </div>
                    <p className="mt-1 break-words text-sm text-neutral-900">{x.finding}</p>
                    {x.suggestion ? <p className="break-words text-sm text-neutral-600">{x.suggestion}</p> : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-neutral-500">Suggestions never change the article. To act on one, edit the article on the Articles page; the SEO is re-checked for the new revision.</p>
          </Card>

          <Card title="The packet">
            <dl className="divide-y divide-neutral-100">
              <Row label="Title tag">{packet.titleTag}</Row>
              <Row label="Title options">{packet.titleOptions.length ? packet.titleOptions.join(" | ") : "-"}</Row>
              <Row label="Meta description">{packet.metaDescription}</Row>
              <Row label="Slug"><Mono>{packet.slug}</Mono></Row>
              <Row label="Canonical address"><Mono>{packet.canonicalUrl}</Mono></Row>
              <Row label="Robots"><Mono>{packet.robots}</Mono></Row>
              <Row label="Language">{packet.language}</Row>
              <Row label="Category">{config.taxonomy.categories.find((c) => c.id === packet.category)?.name ?? packet.category}</Row>
              <Row label="Tags">{packet.tags.join(", ") || "-"}</Row>
              <Row label="Main keyword">{packet.keywords.primary}</Row>
              <Row label="Secondary keywords">{packet.keywords.secondary.join(", ") || "-"}</Row>
              <Row label="Author">{packet.author.name}{packet.author.jobTitle ? `, ${packet.author.jobTitle}` : ""}{packet.author.url ? <> · <Mono>{packet.author.url}</Mono></> : null}</Row>
              <Row label="Publisher">{packet.publisher.name} · <Mono>{packet.publisher.url}</Mono>{packet.publisher.logoUrl ? <> · <Mono>{packet.publisher.logoUrl}</Mono></> : " · no logo yet"}</Row>
            </dl>
          </Card>

          <Card title="Share cards">
            <dl className="divide-y divide-neutral-100">
              <Row label="Open Graph title">{packet.openGraph.title}</Row>
              <Row label="Open Graph description">{packet.openGraph.description}</Row>
              <Row label="Open Graph type · site">{packet.openGraph.type ?? "-"} · {packet.openGraph.siteName ?? "-"}</Row>
              <Row label="Twitter card">{packet.twitter.card ?? "-"} · {packet.twitter.title}</Row>
            </dl>
          </Card>

          <Card title="Image to prepare (required for every post)">
            <dl className="divide-y divide-neutral-100">
              <Row label="Brief">{packet.imageSpec.brief}</Row>
              <Row label="Suggested alt text">{packet.imageSpec.suggestedAlt}</Row>
              <Row label="Ratios">{packet.imageSpec.ratios.join(", ")}</Row>
              <Row label="Required">{packet.imageSpec.required ? "yes" : "no"}</Row>
            </dl>
          </Card>

          <Card title="Questions the article covers">
            {packet.questions.length === 0 ? (
              <p className="text-sm text-neutral-600">None in the brief.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {packet.questions.map((q) => (
                  <li key={q.question} className="break-words">
                    <Badge tone={q.coverage === "missing" ? "warn" : q.coverage === "heading" ? "ok" : "neutral"}>{q.coverage}</Badge> {q.question}
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-neutral-500">FAQ found in the article ({packet.faq.length})</h3>
            {packet.faq.length === 0 ? <p className="mt-1 text-sm text-neutral-600">None. (FAQ rich results are not used in search; the visible FAQ is kept for readers. FAQ structured data is switched off.)</p> : (
              <ul className="mt-1 space-y-2 text-sm">
                {packet.faq.map((f) => (
                  <li key={f.question} className="break-words"><span className="font-medium">{f.question}</span><br />{f.answer}</li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Related pages">
            {packet.relatedLinks.length === 0 ? (
              <p className="text-sm text-neutral-600">None suggested.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {packet.relatedLinks.map((l) => (
                  <li key={l.id} className="break-words">{l.title} · <Mono>{l.url}</Mono> <Badge tone={l.status === "live" ? "ok" : "warn"}>{l.status}</Badge></li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Structured data (JSON-LD)" aside={<div className="flex gap-2"><CopyButton text={jsonLdText} label="Copy JSON" /><CopyButton text={scriptTag} label="Copy as script tags" /></div>}>
            <p className="mb-2 text-xs text-neutral-500">Built by code from templates; the model never writes it. Dates and images are added at publish. You can paste it into the Schema Markup Validator to check it.</p>
            <Pre text={jsonLdText} />
          </Card>

          <Card title="How this version was made">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Made by" value={packet.source === "human" ? "You" : "Engine 3"} hint={formatWhen(packet.createdAt)} />
              <Stat label="Model" value={packet.models.join(", ") || "none"} />
              <Stat label="Tokens" value={`${packet.tokens.input} in / ${packet.tokens.output} out`} />
              <Stat label="Cost" value={`$${packet.costUsd.toFixed(4)}`} />
            </div>
            <p className="mt-3 break-words font-mono text-xs text-neutral-500">{Object.entries(packet.ruleVersions).map(([k, v]) => `${k} v${v}`).join(" · ")} · input {packet.inputHash.slice(0, 12)} · {packet._id}</p>
          </Card>

          {formModel ? (
            <Card title="Your SEO choices">
              <OverrideForm m={formModel} />
            </Card>
          ) : null}

          <Card title={`SEO versions (${packets.length})`}>
            <ul className="divide-y divide-neutral-100 text-sm">
              {packets.map((x) => (
                <li key={x._id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link href={`/seo/${articleId}?p=${x._id}`} className="underline decoration-neutral-300 hover:decoration-neutral-900">
                    version {x.seoRevision} for revision {x.articleRevision}
                  </Link>
                  <Badge tone={x.source === "human" ? "info" : "neutral"}>{x.source === "human" ? "edited by you" : "generated"}</Badge>
                  {x._id === state?.currentPacketId ? <Badge tone="ok">current</Badge> : null}
                  <span className="break-all text-xs text-neutral-500">{x.titleTag} · {formatWhen(x.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}

      {state ? (
        <Card title="What happened">
          <ul className="space-y-1 text-sm">
            {[...state.history].reverse().slice(0, 15).map((h, i) => (
              <li key={i} className="break-words">
                <Badge tone={TONE[h.status]}>{h.status}</Badge> <span className="text-xs text-neutral-500">{formatWhen(h.at)} · {h.by}</span>{h.note ? <span className="text-neutral-700"> · {h.note}</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {gate.ok ? (
        <Card title="The article (read only)">
          <dl className="divide-y divide-neutral-100">
            <Row label="Revision">{gate.input.revision.revision} · {gate.input.revision.wordCount} words</Row>
            <Row label="Summary">{gate.input.revision.summary}</Row>
            <Row label="Search intent">{gate.input.packet.searchIntent} · {gate.input.packet.funnelStage} · {gate.input.packet.topicType}</Row>
            <Row label="Target reader">{gate.input.packet.targetReader || "-"}</Row>
            <Row label="Brief questions">{gate.input.packet.relatedQuestions.join(" | ") || "-"}</Row>
          </dl>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-neutral-700">Show the article text</summary>
            <div className="mt-2"><Pre text={gate.input.revision.bodyMarkdown} /></div>
          </details>
        </Card>
      ) : null}
    </div>
  );
}
