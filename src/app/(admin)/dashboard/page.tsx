import { SearchConsoleCard } from "./search-console";
import type { ReactNode } from "react";
import { formatWhen } from "@/lib/admin/format";
import { RUN_KEY_PATTERN, isResumable } from "@/lib/admin/research-requests";
import { requireAdmin } from "@/lib/auth/session";
import { getCollections } from "@/lib/db/collections";
import { coreEnvSchema, readEnv } from "@/lib/env";
import { MongoSerpStore } from "@/lib/db/serp.repo";
import { getRuntimeSettings } from "@/lib/db/settings";
import { MongoUsageStore } from "@/lib/db/usage.repo";
import { SpendMeter } from "@/lib/spend/meter";
import type { ResearchRunDoc } from "@/schemas";
import { Badge, Card, NoticeBanner, Stat, buttonClass } from "../components";
import { noticeFor } from "../notices";
import { resumeRunAction, runResearchAction, setPausedAction } from "./actions";

export const dynamic = "force-dynamic";

type Loaded<T> = { ok: true; data: T } | { ok: false };

/** One failing query must not blank the whole page; details go to the server log, never to the browser. */
async function load<T>(name: string, fn: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    console.error(`dashboard: could not load ${name}:`, err instanceof Error ? err.message : "unknown error");
    return { ok: false };
  }
}

const unavailable = (what: string): ReactNode => <span className="text-sm text-red-700">{what} unavailable</span>;

const STATUS_TONE: Record<ResearchRunDoc["status"], "ok" | "warn" | "error" | "info"> = {
  running: "info",
  completed: "ok",
  completed_with_errors: "warn",
  stopped_paused: "warn",
  stopped_spend_cap: "warn",
  stopped_serp_cap: "warn",
  partial_serp_failure: "warn",
  rate_limited: "warn",
  failed: "error",
};

const money = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ r?: string; gsc?: string; k?: string }> }) {
  await requireAdmin();
  const { r, k, gsc } = await searchParams;
  const siteId = readEnv(coreEnvSchema).SITE_ID;
  const now = new Date();

  // The database connection is loaded like everything else: when it is down the page says so instead of failing.
  const db = await load("database connection", () => getCollections());
  if (!db.ok) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
        <NoticeBanner notice={noticeFor(r)} />
        <Card>
          <p className="text-sm text-red-700">
            The database is not reachable right now, so nothing can be shown or changed. Check MongoDB Atlas (cluster running,
            this server&apos;s IP allowed) and the MONGODB_URI setting, then reload.
          </p>
        </Card>
      </div>
    );
  }
  const cols = db.data;

  const settings = await load("settings", () => getRuntimeSettings(cols.config, siteId));
  const serp = await load("serp usage", () => new MongoSerpStore(cols, siteId).report());
  const spend = await load("spend", async () => {
    const cap = settings.ok ? settings.data.monthlySpendCapUsd : null;
    return new SpendMeter({ store: new MongoUsageStore(cols.usageLogs, siteId), getCapUsd: async () => cap }).status();
  });
  const runs = await load("runs", () => cols.researchRuns.find({ siteId }).sort({ startedAt: -1 }).limit(8).toArray());
  const counts = await load("topic counts", async () => ({
    shortlisted: await cols.topics.countDocuments({ siteId, status: "shortlisted" }),
    approved: await cols.topics.countDocuments({ siteId, status: "approved" }),
    briefsReady: await cols.topics.countDocuments({ siteId, status: "brief_ready" }),
  }));

  const paused = settings.ok ? settings.data.engine1Paused : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
        <p className="mt-1 text-sm text-neutral-600">Engine 1 control and health. Other engines will appear here as they are built.</p>
      </div>

      <NoticeBanner notice={noticeFor(r)} extra={k && RUN_KEY_PATTERN.test(k) ? k : undefined} />

      <div className="grid gap-6 md:grid-cols-2">
        <Card
          title="Engine 1"
          aside={
            paused === null ? null : paused ? <Badge tone="warn">paused</Badge> : <Badge tone="ok">running</Badge>
          }
        >
          {!settings.ok ? (
            <p className="text-sm text-red-700">
              Runtime settings are unavailable. If this is a new database, run <code>npm run db:init</code>.
            </p>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-neutral-500">
                Last changed {formatWhen(settings.data.updatedAt)} by {settings.data.updatedBy}
              </p>
              <form action={setPausedAction}>
                <input type="hidden" name="paused" value={paused ? "false" : "true"} />
                <button className={paused ? buttonClass.primary : buttonClass.secondary}>
                  {paused ? "Resume Engine 1" : "Pause Engine 1"}
                </button>
              </form>
              <div className="flex flex-wrap gap-2 border-t border-neutral-100 pt-4">
                <form action={runResearchAction}>
                  <input type="hidden" name="preset" value="full" />
                  <button className={buttonClass.primary} disabled={paused === true}>
                    Run weekly research now
                  </button>
                </form>
                <form action={runResearchAction}>
                  <input type="hidden" name="preset" value="small" />
                  <button className={buttonClass.secondary} disabled={paused === true}>
                    Small test run (3 seeds)
                  </button>
                </form>
              </div>
              <p className="text-xs text-neutral-500">
                The full run uses every seed and the configured evidence and shortlist sizes. Runs one at a time; the weekly
                schedule is Monday 06:00 IST.
              </p>
            </div>
          )}
        </Card>

        <Card title="Waiting on you">
          {counts.ok ? (
            <div className="grid grid-cols-3 gap-4">
              <Stat label="Shortlisted" value={counts.data.shortlisted} hint="waiting for a decision" />
              <Stat label="Approved" value={counts.data.approved} hint="waiting for a brief" />
              <Stat label="Briefs ready" value={counts.data.briefsReady} hint="waiting for your review" />
            </div>
          ) : (
            unavailable("Topic counts")
          )}
        </Card>

        <Card title="Model spend this month">
          {spend.ok ? (
            <div className="space-y-1">
              <Stat
                label={spend.data.capUsd > 0 ? `of ${money(spend.data.capUsd)} cap` : "cap"}
                value={money(spend.data.usedUsd)}
                hint={spend.data.reason}
              />
              {spend.data.state !== "ok" ? <Badge tone={spend.data.state === "blocked" ? "error" : "warn"}>{spend.data.state}</Badge> : null}
            </div>
          ) : (
            unavailable("Spend")
          )}
        </Card>

        <Card title="SERP credits (counted by the app)">
          {serp.ok ? (
            <div className="grid grid-cols-3 gap-4">
              <Stat label="Today" value={serp.data.today} />
              <Stat
                label="This week"
                value={serp.data.week}
                hint={settings.ok ? `cap ${settings.data.weeklySerpCallCap ?? "not set (blocked)"}` : undefined}
              />
              <Stat
                label="This month"
                value={serp.data.month}
                hint={settings.ok ? `cap ${settings.data.monthlySerpCallCap ?? "not set (blocked)"}` : undefined}
              />
            </div>
          ) : (
            unavailable("SERP usage")
          )}
        </Card>
      </div>

      <SearchConsoleCard result={gsc} siteId={siteId} />

      <Card title="Recent research runs">
        {!runs.ok ? (
          unavailable("Runs")
        ) : runs.data.length === 0 ? (
          <p className="text-sm text-neutral-600">No runs yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Run</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Started</th>
                  <th className="py-2 pr-4 font-medium">Shortlisted</th>
                  <th className="py-2 pr-4 font-medium">Credits</th>
                  <th className="py-2 pr-4 font-medium">Model calls / cost</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {runs.data.map((run) => (
                  <tr key={run._id} className="align-top">
                    <td className="py-2 pr-4 font-mono text-xs">{run.runKey}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={STATUS_TONE[run.status]}>{run.status}</Badge>
                      {run.errors.length ? <div className="mt-1 text-xs text-neutral-500">{run.errors.length} error(s)</div> : null}
                    </td>
                    <td className="py-2 pr-4 text-xs text-neutral-600">{formatWhen(run.startedAt)}</td>
                    <td className="py-2 pr-4 tabular-nums">{run.counts["status_shortlisted"] ?? 0}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {run.serpCallsUsed}
                      {(run.counts["discoverySearches"] || run.serpCallsByTier?.["p3_paa"]) ? (
                        <div className="mt-1 text-xs text-neutral-500">
                          {run.serpCallsByTier?.["p3_paa"] ?? 0} follow-up credits before retries · {run.counts["discoverySuggestions"] ?? 0} distinct suggestions
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {run.modelCalls} / {money(run.estimatedCostUsd)}
                    </td>
                    <td className="py-2 text-right">
                      {isResumable(run, now) ? (
                        <form action={resumeRunAction}>
                          <input type="hidden" name="runKey" value={run.runKey} />
                          <button className={buttonClass.secondary}>Resume</button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}