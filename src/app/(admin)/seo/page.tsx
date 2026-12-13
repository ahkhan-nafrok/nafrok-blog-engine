import Link from "next/link";
import { loadSeoInput } from "@/engines/seo/gate";
import { STALE_PREPARING_MS } from "@/engines/seo/state";
import { formatWhen, clip } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { makeSeoDeps } from "@/lib/seo-deps";
import type { SeoPacketDoc, SeoStateDoc } from "@/schemas/seo/store";
import { Badge, Card, NoticeBanner, buttonClass } from "../components";
import { requestSeoAction, setPausedAction } from "./actions";
import { seoNoticeFor } from "./notices";

export const dynamic = "force-dynamic";

type Row = { articleId: string; revision: number; title: string; state: SeoStateDoc | null; packet: SeoPacketDoc | null; problem?: string };

const TONE = { preparing: "info", ready: "ok", held: "warn", failed: "error" } as const;

function RequestButton({ articleId, kind, label }: { articleId: string; kind: "prepare" | "retry" | "regenerate"; label: string }) {
  return (
    <form action={requestSeoAction} className="inline">
      <input type="hidden" name="articleId" value={articleId} />
      <input type="hidden" name="kind" value={kind} />
      <button className={buttonClass.secondary}>{label}</button>
    </form>
  );
}

export default async function SeoListPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requireAdmin();
  const { r } = await searchParams;
  let rows: Row[] = [];
  let paused = true;
  let modelReady = false;
  let enabled = true;
  let failed = false;
  try {
    const deps = await makeSeoDeps();
    const siteId = deps.config.site.siteId;
    paused = await deps.settings.isPaused(siteId);
    modelReady = deps.drafter.ready;
    enabled = deps.config.limits.enabled;
    const drafted = await deps.source.listDrafted(50);
    const states = new Map((await deps.states.getMany(siteId, drafted.map((d) => d.articleId))).map((s) => [s.articleId, s]));
    rows = await Promise.all(
      drafted.map(async (d): Promise<Row> => {
        const state = states.get(d.articleId) ?? null;
        const packet = state?.currentPacketId ? await deps.packets.get(siteId, state.currentPacketId) : null;
        const g = await loadSeoInput(deps.source, { articleId: d.articleId });
        return { articleId: d.articleId, revision: d.currentRevision, title: g.ok ? g.input.revision.title : d.articleId, state, packet, ...(g.ok ? {} : { problem: `${g.reason}: ${g.detail}` }) };
      }),
    );
  } catch (err) {
    console.error("seo: could not load:", err instanceof Error ? err.message : "unknown error");
    failed = true;
  }

  if (failed) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">SEO</h1>
        <Card>
          <p className="text-sm text-red-700">The SEO data could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.</p>
        </Card>
      </div>
    );
  }

  const now = new Date().getTime();
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">SEO</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Engine 3. Reads each drafted article and prepares everything a search engine and a share card need. It never edits the article text; you control the SEO fields here.
        </p>
      </div>
      <NoticeBanner notice={seoNoticeFor(r)} />

      <Card
        title="Engine 3 status"
        aside={
          <form action={setPausedAction}>
            <input type="hidden" name="paused" value={paused ? "0" : "1"} />
            <button className={paused ? buttonClass.primary : buttonClass.secondary}>{paused ? "Resume Engine 3" : "Pause Engine 3"}</button>
          </form>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={paused ? "warn" : "ok"}>{paused ? "paused" : "running"}</Badge>
          <Badge tone={modelReady ? "ok" : "warn"}>{modelReady ? "drafter connected" : "no model connected yet"}</Badge>
          {!enabled ? <Badge tone="error">switched off in config</Badge> : null}
        </div>
        {!modelReady ? <p className="mt-2 text-sm text-neutral-600">Until a model is connected (phase E3-4), automatic runs do nothing. You can still edit existing SEO versions here.</p> : null}
        {paused && modelReady ? <p className="mt-2 text-sm text-neutral-600">While paused, nothing new starts automatically. Buttons below still send a request, but it is skipped until you resume.</p> : null}
      </Card>

      <Card title={`Drafted articles (${rows.length}${rows.length >= 50 ? ", newest 50 shown" : ""})`}>
        {rows.length === 0 ? (
          <p className="text-sm text-neutral-600">No drafted articles yet. Write one on the Articles page.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {rows.map((row) => {
              const s = row.state;
              const stale = !!s && s.articleRevision < row.revision;
              const stuck = s?.status === "preparing" && now - s.updatedAt.getTime() > STALE_PREPARING_MS;
              const actions = row.packet ? row.packet.reports.filter((x) => x.severity === "action").length : 0;
              return (
                <li key={row.articleId} className="py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/seo/${row.articleId}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
                      {clip(row.title, 120)}
                    </Link>
                    {s ? <Badge tone={TONE[s.status]}>{s.status}</Badge> : <Badge>no SEO yet</Badge>}
                    {stale ? <Badge tone="warn">article has a newer revision</Badge> : null}
                    {stuck ? <Badge tone="warn">no progress for a while</Badge> : null}
                    {row.packet?.source === "human" ? <Badge tone="info">edited by you</Badge> : null}
                    <span className="text-xs text-neutral-500">{formatWhen(s?.updatedAt)}</span>
                  </div>
                  {row.problem ? <p className="mt-1 break-words text-sm text-red-700">{clip(row.problem, 300)}</p> : null}
                  {row.packet ? (
                    <p className="mt-1 break-words text-sm text-neutral-700">
                      <span className="font-mono text-xs">/blog/{row.packet.slug}</span> · {row.packet.titleTag.length} char title · {row.packet.publishBlockers.length} publish blocker(s) · {actions} suggestion(s) to act on
                    </p>
                  ) : null}
                  {s?.failure ? (
                    <p className="mt-1 break-words text-sm text-neutral-700">
                      {s.failure.kind}: {s.failure.reason}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link href={`/seo/${row.articleId}`} className={buttonClass.secondary}>
                      Open
                    </Link>
                    {!s || stale ? <RequestButton articleId={row.articleId} kind="prepare" label="Prepare SEO" /> : null}
                    {s && (s.status === "failed" || s.status === "held") ? <RequestButton articleId={row.articleId} kind="retry" label="Try again" /> : null}
                    {s?.status === "ready" ? <RequestButton articleId={row.articleId} kind="regenerate" label="Regenerate" /> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
