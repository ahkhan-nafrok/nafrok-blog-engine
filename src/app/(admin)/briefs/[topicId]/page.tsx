import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { NOT_MEASURED } from "@/schemas";
import { adminContext } from "@/lib/admin/context";
import { formatWhen, percent, safeHttpUrl } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { MongoBriefStore } from "@/lib/db/brief.repo";
import { NOTE_MAX_CHARS } from "@/engines/research/approval/decide";
import { Badge, Card, buttonClass } from "../../components";
import { packetDecisionAction } from "../actions";

export const dynamic = "force-dynamic";

const TOPIC_ID = /^top_[0-9a-f-]{36}$/;

function List({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-neutral-500">{empty}</p>;
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-800">
      {items.map((x, i) => (
        <li key={i} className="break-words">
          {x}
        </li>
      ))}
    </ul>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="mt-0.5 break-words text-sm text-neutral-900">{children}</div>
    </div>
  );
}

function ExternalLink({ url, label }: { url: string; label: string }) {
  const href = safeHttpUrl(url);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline decoration-neutral-300 hover:decoration-neutral-700">
      {label}
    </a>
  ) : (
    <span>{label}</span>
  );
}

export default async function BriefPage({ params }: { params: Promise<{ topicId: string }> }) {
  await requireAdmin();
  const { topicId } = await params;
  if (!TOPIC_ID.test(topicId)) notFound();
  const { siteId, cols } = await adminContext();
  const store = new MongoBriefStore(cols, siteId);
  const topic = await store.getTopic(topicId);
  const version = topic?.brief?.packetVersion;
  const packet = version ? await store.getPacket(topicId, version) : await store.getLatestPacket(topicId);
  if (!topic || !packet) notFound();
  const canDecide = topic.status === "brief_ready" && version === packet.packetVersion && topic.brief?.outcome === "ready";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/briefs" className="text-sm text-neutral-500 hover:text-neutral-900">
          ← Briefs
        </Link>
        <h1 className="mt-2 break-words text-xl font-semibold tracking-tight">{packet.workingTitle}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge tone={topic.status === "queued" ? "ok" : "info"}>{topic.status}</Badge>
          <Badge>v{packet.packetVersion}</Badge>
          <Badge>{packet.topicType}</Badge>
          <Badge tone="info">{packet.searchIntent}</Badge>
          <Badge tone="info">{packet.funnelStage}</Badge>
          {packet.riskFlags.map((f) => (
            <Badge key={f} tone="warn">
              {f.replace(/_/g, " ")}
            </Badge>
          ))}
          <span className="text-xs text-neutral-500">made {formatWhen(packet.createdAt)} · {packet.models.join(", ")}</span>
        </div>
        {packet.riskFlags.includes("thin_evidence") ? (
          <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Thin evidence: fewer than two independent sites were read for this topic. Read the sources before you approve it.
          </p>
        ) : null}
      </div>

      <Card title="Description (what the article must answer)">
        <p className="whitespace-pre-line break-words text-sm leading-6 text-neutral-900">{packet.description}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Primary keyword">{packet.primaryKeyword}</Field>
          <Field label="Target reader">{packet.targetReader}</Field>
          <Field label="Angle">{packet.angle}</Field>
          <Field label="Suggested call to action">{packet.suggestedCTA}</Field>
          <Field label="Search volume">{packet.metrics.volume === NOT_MEASURED ? "not measured" : packet.metrics.volume}</Field>
          <Field label="Competition (proxy)">
            {percent(packet.metrics.competitionProxy.value)} <span className="text-xs text-neutral-500">{packet.metrics.competitionProxy.label}</span>
          </Field>
          {packet.expiresAt ? <Field label="Expires">{formatWhen(packet.expiresAt)}</Field> : null}
        </div>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title={`Must cover (${packet.mustCover.length})`}>
          <List items={packet.mustCover} empty="none" />
        </Card>
        <Card title={`Must avoid (${packet.mustAvoid.length})`}>
          <List items={packet.mustAvoid} empty="none" />
        </Card>
        <Card title={`Secondary keywords (${packet.secondaryKeywords.length})`}>
          <List items={packet.secondaryKeywords} empty="none chosen" />
        </Card>
        <Card title={`Related questions (${packet.relatedQuestions.length})`}>
          <List items={packet.relatedQuestions} empty="none found" />
        </Card>
        <Card title={`Outline gaps (${packet.outlineGaps.length})`}>
          <List items={packet.outlineGaps} empty="none chosen" />
        </Card>
        <Card title={`Key facts (${packet.keyFacts.length})`}>
          {packet.keyFacts.length === 0 ? (
            <p className="text-sm text-neutral-500">No sourced facts. The writer must not state figures.</p>
          ) : (
            <ul className="space-y-2 text-sm text-neutral-800">
              {packet.keyFacts.map((f, i) => (
                <li key={i} className="break-words">
                  “{f.statement}”{" "}
                  <span className="text-xs text-neutral-500">
                    (<ExternalLink url={f.sourceUrl} label="source" />, {formatWhen(f.retrievedAt)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title={`Sources read (${packet.sources.length})`}>
        {packet.sources.length === 0 ? (
          <p className="text-sm text-neutral-500">No page could be read.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {packet.sources.map((s) => (
              <li key={s.url} className="break-words">
                <ExternalLink url={s.url} label={s.title} />
              </li>
            ))}
          </ul>
        )}
        {packet.trail?.skipped.length ? (
          <details className="mt-3 text-xs text-neutral-600">
            <summary className="cursor-pointer">Pages that could not be read ({packet.trail.skipped.length})</summary>
            <ul className="mt-2 space-y-1">
              {packet.trail.skipped.map((s, i) => (
                <li key={i} className="break-words">
                  {s.url}: {s.reason}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {packet.trail ? (
          <details className="mt-3 text-xs text-neutral-600">
            <summary className="cursor-pointer">Competitor headings read</summary>
            <div className="mt-2 space-y-3">
              {packet.trail.pages.map((p) => (
                <div key={p.url}>
                  <div className="font-medium text-neutral-800">{p.title}</div>
                  <ul className="mt-1 space-y-0.5">
                    {p.headings.map((h, i) => (
                      <li key={i} style={{ paddingLeft: `${(h.level - 1) * 12}px` }} className="break-words">
                        H{h.level} {h.text}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        ) : null}
        {packet.trail?.gate.notes.length ? (
          <p className="mt-3 text-xs text-neutral-500">Quality gate notes: {packet.trail.gate.notes.join("; ")}</p>
        ) : null}
      </Card>

      {canDecide ? (
        <Card title="Your decision">
          <form action={packetDecisionAction}>
            <input type="hidden" name="packetVersion" value={packet.packetVersion} />
            <input type="hidden" name="topicId" value={topic._id} />
            <textarea
              name="note"
              rows={2}
              maxLength={NOTE_MAX_CHARS}
              placeholder="Note (optional to approve; required to send back)"
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button name="decision" value="queue" className={buttonClass.primary}>
                Approve for writing
              </button>
              <button name="decision" value="send_back" className={buttonClass.danger}>
                Send back
              </button>
            </div>
            <p className="mt-2 text-xs text-neutral-500">Editing fields here is not built yet; send it back with a note and try again.</p>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
