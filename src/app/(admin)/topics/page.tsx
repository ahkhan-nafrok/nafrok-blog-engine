import { NOT_MEASURED, type TopicDoc } from "@/schemas";
import { adminContext } from "@/lib/admin/context";
import { clip, formatWhen, percent, safeHttpUrl } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { MongoApprovalStore, type TopicsPage as TopicsPageData, type TopicWithRun } from "@/lib/db/approval.repo";
import { NOTE_MAX_CHARS } from "@/engines/research/approval/decide";
import { Badge, Card, NoticeBanner, buttonClass } from "../components";
import { buyerTask } from "@/engines/research/scoring/score";
import { noticeFor } from "../notices";
import { decideAction } from "./actions";

export const dynamic = "force-dynamic";

const volumeOf = (t: TopicDoc): string => {
  const planner = t.evidence.find((e) => e.kind === "keyword_planner_range");
  return planner ? `${planner.value} (${planner.source})` : NOT_MEASURED;
};

function SourceList({ topic }: { topic: TopicDoc }) {
  return (
    <ul className="space-y-1 text-xs text-neutral-600">
      {topic.sources.map((s, i) => {
        const href = safeHttpUrl(s.url);
        const label = `${s.kind}: ${s.name}${s.seedPhrase ? ` (from “${s.seedPhrase}”)` : ""}`;
        return (
          <li key={i} className="break-words">
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline decoration-neutral-300 hover:decoration-neutral-700">
                {label}
              </a>
            ) : (
              label
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ShortlistCard({ item }: { item: TopicWithRun }) {
  const t = item.topic;
  const overlaps = t.verdict?.verdict === "CANNIBALIZATION_RISK";
  const task = t.allowTermMatch && buyerTask(t.displayKeyword);
  return (
    <article className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-neutral-900">{t.displayKeyword}</h3>
          {t.angle ? <p className="mt-1 text-sm text-neutral-600">{t.angle}</p> : null}
        </div>
        <div className="text-right">
          <div className="text-2xl font-semibold tabular-nums">{t.score ?? "-"}</div>
          <div className="text-xs text-neutral-500">score / 100</div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge>{t.type}</Badge>
        {task ? <Badge tone="info">{task}</Badge> : null}
        {t.intent ? <Badge tone="info">{t.intent}</Badge> : null}
        {t.funnelStage ? <Badge tone="info">{t.funnelStage}</Badge> : null}
        {t.relevance !== undefined ? <Badge tone={t.relevance >= 4 ? "ok" : "neutral"}>relevance {t.relevance}/5</Badge> : null}
        {t.timeSensitive ? <Badge tone="warn">time-sensitive{t.expiresAt ? `, expires ${formatWhen(t.expiresAt)}` : ""}</Badge> : null}
        {t.needsPrimarySource ? <Badge tone="warn">needs primary source</Badge> : null}
        {overlaps ? <Badge tone="warn">may overlap {t.verdict?.matchedTopicIds.length ?? 0} existing topic(s)</Badge> : null}
        {item.runKey ? <Badge>{item.runKey}</Badge> : null}
      </div>

      <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-wide text-neutral-500">Search volume</dt>
          <dd>{volumeOf(t)}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-neutral-500">Competition (proxy)</dt>
          <dd>
            {t.competitionProxy
              ? `${percent(t.competitionProxy.value)} · ${t.competitionProxy.heavyDomainCount} big domain(s) in top 10`
              : NOT_MEASURED}
          </dd>
          <dd className="text-xs text-neutral-500">proxy, not measured keyword difficulty</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-neutral-500">Why relevant</dt>
          <dd className="text-neutral-700">{t.relevanceReason ? clip(t.relevanceReason, 220) : "-"}</dd>
        </div>
      </dl>

      <div className="mt-4 space-y-2 text-sm">
        <details>
          <summary className="cursor-pointer text-neutral-700">Why it scored ({t.scoreReasons.length})</summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-neutral-600">
            {t.scoreReasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          {t.scoreBreakdown.length ? (
            <table className="mt-2 w-full max-w-md text-xs">
              <thead className="text-left text-neutral-500">
                <tr>
                  <th className="font-medium">Factor</th>
                  <th className="font-medium">Weight</th>
                  <th className="font-medium">Value</th>
                  <th className="font-medium">Points</th>
                </tr>
              </thead>
              <tbody className="tabular-nums text-neutral-700">
                {t.scoreBreakdown.map((f) => (
                  <tr key={f.factor}>
                    <td>{f.factor}</td>
                    <td>{f.weight}</td>
                    <td>{f.value.toFixed(2)}</td>
                    <td>{f.points.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </details>
        <details>
          <summary className="cursor-pointer text-neutral-700">Evidence ({t.evidence.length})</summary>
          <ul className="mt-2 space-y-1 text-xs text-neutral-600">
            {t.evidence.length === 0 ? <li>none recorded</li> : null}
            {t.evidence.map((e, i) => (
              <li key={i} className="break-words">
                <span className="font-medium text-neutral-800">{e.kind}</span>: {clip(String(e.value), 300)}{" "}
                <span className="text-neutral-400">
                  ({e.source}, {formatWhen(e.retrievedAt)})
                </span>
              </li>
            ))}
          </ul>
        </details>
        <details>
          <summary className="cursor-pointer text-neutral-700">Sources ({t.sources.length})</summary>
          <div className="mt-2">
            <SourceList topic={t} />
          </div>
        </details>
      </div>

      <form action={decideAction} className="mt-4 border-t border-neutral-100 pt-4">
        <input type="hidden" name="topicId" value={t._id} />
        <textarea
          name="note"
          rows={2}
          maxLength={NOTE_MAX_CHARS}
          placeholder="Optional note: why this decision?"
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <button name="decision" value="approve" className={buttonClass.primary}>
            Approve for writing
          </button>
          <button name="decision" value="defer" className={buttonClass.secondary}>
            Defer
          </button>
          <button name="decision" value="reject" className={buttonClass.danger}>
            Reject
          </button>
        </div>
      </form>
    </article>
  );
}

function DecidedRow({ item }: { item: TopicWithRun }) {
  const t = item.topic;
  const last = t.statusHistory.at(-1);
  const reopenable = t.status === "rejected" || t.status === "deferred";
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-words font-medium text-neutral-900">{t.displayKeyword}</span>
        <Badge tone={t.status === "approved" ? "ok" : t.status === "rejected" ? "error" : "warn"}>{t.status}</Badge>
        {item.runKey ? <Badge>{item.runKey}</Badge> : null}
        <span className="text-xs text-neutral-500">{formatWhen(last?.at ?? t.updatedAt)}</span>
      </div>
      {last?.note ? <p className="mt-1 break-words text-sm text-neutral-600">“{last.note}”</p> : null}
      {t.status === "approved" ? <p className="mt-1 text-xs text-neutral-500">Waiting for a brief. Open the Briefs page to build or read it.</p> : null}
      {reopenable ? (
        <form action={decideAction} className="mt-2 flex flex-wrap items-center gap-2">
          <input type="hidden" name="topicId" value={t._id} />
          <input type="hidden" name="decision" value="reopen" />
          <input
            name="note"
            required
            maxLength={NOTE_MAX_CHARS}
            placeholder="Why reopen? (required)"
            className="min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm outline-none focus:border-neutral-900"
          />
          <button className={buttonClass.secondary}>Reopen</button>
        </form>
      ) : null}
    </li>
  );
}

export default async function TopicsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requireAdmin();
  const { r } = await searchParams;
  let page: TopicsPageData | null = null;
  try {
    const { siteId, cols } = await adminContext();
    page = await new MongoApprovalStore(cols.topics, cols.researchRuns, siteId).loadTopicsPage();
  } catch (err) {
    console.error("topics: could not load:", err instanceof Error ? err.message : "unknown error");
  }
  if (!page) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Topics</h1>
        <NoticeBanner notice={noticeFor(r)} />
        <Card>
          <p className="text-sm text-red-700">
            The topics could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Topics</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Engine 1 shortlist. Nothing is written until you approve a topic. {page.shortlist.length} waiting for a decision.
        </p>
      </div>

      <NoticeBanner notice={noticeFor(r)} />

      {page.shortlist.length === 0 ? (
        <Card>
          <p className="text-sm text-neutral-600">
            Nothing is waiting. Start a research run from the Dashboard; its shortlist appears here.
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {page.shortlist.map((item) => (
            <ShortlistCard key={item.topic._id} item={item} />
          ))}
        </div>
      )}

      <Card title={`Recent decisions (${page.decided.length})`}>
        {page.decided.length === 0 ? (
          <p className="text-sm text-neutral-600">No decisions yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {page.decided.map((item) => (
              <DecidedRow key={item.topic._id} item={item} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
