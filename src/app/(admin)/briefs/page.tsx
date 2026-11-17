import Link from "next/link";
import type { TopicDoc } from "@/schemas";
import { adminContext } from "@/lib/admin/context";
import { clip, formatWhen } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { MongoBriefStore, type BriefListing } from "@/lib/db/brief.repo";
import { Badge, Card, NoticeBanner, buttonClass } from "../components";
import { noticeFor } from "../notices";
import { startBriefAction } from "./actions";

export const dynamic = "force-dynamic";

const OUTCOME_LABEL: Record<NonNullable<TopicDoc["brief"]>["outcome"], { text: string; tone: "ok" | "warn" | "error" }> = {
  ready: { text: "brief was sent back", tone: "warn" },
  gate_failed: { text: "failed the quality gate", tone: "error" },
  technical_failure: { text: "technical failure", tone: "error" },
  budget_stopped: { text: "stopped by a limit", tone: "warn" },
  rate_limited: { text: "provider rate limit", tone: "warn" },
};

function WaitingRow({ topic }: { topic: TopicDoc }) {
  const b = topic.brief;
  const last = topic.statusHistory.at(-1);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-words font-medium text-neutral-900">{topic.displayKeyword}</span>
        {b ? <Badge tone={OUTCOME_LABEL[b.outcome].tone}>{OUTCOME_LABEL[b.outcome].text}</Badge> : <Badge tone="info">waiting for its brief</Badge>}
        <span className="text-xs text-neutral-500">{formatWhen(b?.at ?? last?.at ?? topic.updatedAt)}</span>
      </div>
      {last?.note && last.to === "approved" && last.from === "brief_ready" ? (
        <p className="mt-1 break-words text-sm text-neutral-600">Sent back: “{last.note}”</p>
      ) : null}
      {b && b.outcome !== "ready" && b.reasons.length ? (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-neutral-700">
          {b.reasons.map((r, i) => (
            <li key={i} className="break-words">
              {r}
            </li>
          ))}
        </ul>
      ) : null}
      {b?.candidateJson ? (
        <details className="mt-2 text-xs text-neutral-600">
          <summary className="cursor-pointer">The rejected brief (for inspection)</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-neutral-50 p-3">{b.candidateJson}</pre>
        </details>
      ) : null}
      <form action={startBriefAction} className="mt-3">
        <input type="hidden" name="topicId" value={topic._id} />
        <button className={buttonClass.secondary}>{b && b.outcome !== "ready" ? "Try again" : "Make brief now"}</button>
      </form>
    </li>
  );
}

function ReadyRow({ topic }: { topic: TopicDoc }) {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/briefs/${topic._id}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
          {topic.displayKeyword}
        </Link>
        <Badge tone="ok">brief v{topic.brief?.packetVersion ?? 1} ready</Badge>
        <span className="text-xs text-neutral-500">{formatWhen(topic.updatedAt)}</span>
      </div>
      <p className="mt-1 text-xs text-neutral-500">Open it to read the brief and approve it for writing, or send it back.</p>
    </li>
  );
}

export default async function BriefsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requireAdmin();
  const { r } = await searchParams;
  let rows: BriefListing[] | null = null;
  try {
    const { siteId, cols } = await adminContext();
    rows = await new MongoBriefStore(cols, siteId).listBriefTopics();
  } catch (err) {
    console.error("briefs: could not load:", err instanceof Error ? err.message : "unknown error");
  }
  if (!rows) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Briefs</h1>
        <NoticeBanner notice={noticeFor(r)} />
        <Card>
          <p className="text-sm text-red-700">The briefs could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.</p>
        </Card>
      </div>
    );
  }

  const waiting = rows.filter((x) => x.topic.status === "approved").map((x) => x.topic);
  const ready = rows.filter((x) => x.topic.status === "brief_ready").map((x) => x.topic);
  const queued = rows.filter((x) => x.topic.status === "queued").map((x) => x.topic);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Briefs</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Engine 1, Phase B. Approving a topic starts its brief automatically. Nothing is written until you approve a finished brief.
        </p>
      </div>
      <NoticeBanner notice={noticeFor(r)} />

      <Card title={`Ready to read (${ready.length})`}>
        {ready.length === 0 ? <p className="text-sm text-neutral-600">No finished briefs are waiting.</p> : <ul className="divide-y divide-neutral-100">{ready.map((t) => <ReadyRow key={t._id} topic={t} />)}</ul>}
      </Card>

      <Card title={`Approved, waiting for a brief (${waiting.length})`}>
        {waiting.length === 0 ? <p className="text-sm text-neutral-600">None. Approve a topic on the Topics page to start one.</p> : <ul className="divide-y divide-neutral-100">{waiting.map((t) => <WaitingRow key={t._id} topic={t} />)}</ul>}
      </Card>

      <Card title={`Approved for writing (${queued.length})`}>
        {queued.length === 0 ? (
          <p className="text-sm text-neutral-600">None yet. Engine 2 will pick these up when it is built.</p>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {queued.map((t) => (
              <li key={t._id} className="flex flex-wrap items-center gap-2 py-2">
                <Link href={`/briefs/${t._id}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
                  {clip(t.displayKeyword, 120)}
                </Link>
                <Badge>queued</Badge>
                <span className="text-xs text-neutral-500">{formatWhen(t.updatedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
