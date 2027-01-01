import {
  integrationEnabled,
  property,
  reportSummary,
  reportWindow,
} from "@/engines/research/search-console";
import { formatWhen } from "@/lib/admin/format";
import { getDb } from "@/lib/db/client";
import { latestWeek } from "@/lib/db/search-console";
import { googleConfig, connectionDate, callbackPath } from "@/lib/gsc-oauth";
import { Badge, Card, buttonClass } from "../components";

export async function SearchConsoleCard({
  siteId,
  result,
}: {
  siteId: string;
  result?: string | undefined;
}) {
  if (!integrationEnabled()) return null;
  const title = "Search Console · nafrok.com";
  if (!googleConfig())
    return <Card title={title}>Check the Google identity settings in Vercel.</Card>;
  const current = await getDb()
    .then((db) => Promise.all([connectionDate(db, siteId), latestWeek(db, siteId)]))
    .catch(() => null);
  if (!current) return <Card title={title}>Weekly report unavailable.</Card>;
  const [date, data] = current;
  const messages = new Map([
    [
      "property",
      "Check that the Search Console API is enabled and choose the verified nafrok.com owner.",
    ],
    ["expired", "The request expired. Start again from this dashboard."],
    ["denied", "Google access was cancelled."],
    ["consent", "Approve read-only Search Console access to complete the connection."],
    ["failed", "Connection failed. Check the OAuth client, secret and exact redirect URI."],
  ]);
  const message = messages.get(result ?? "");
  const control = (
    <div className="mb-3 space-y-2 text-sm">
      {message && (
        <p role="alert" className="text-red-700">
          {message}
        </p>
      )}
      <form action={callbackPath} method="post" className="flex flex-wrap items-center gap-3">
        <button className={buttonClass.secondary} type="submit">
          {date ? "Reconnect Google Search Console" : "Connect Google Search Console"}
        </button>
        <span>
          {date
            ? "Connected " + formatWhen(date)
            : "Use the Google account that owns nafrok.com. Read-only access."}
        </span>
      </form>
    </div>
  );
  if (!data)
    return (
      <Card title={title}>
        {control}
        {date && <p>Weekly import on Sundays at 08:23 IST. Engine 1 must be running.</p>}
      </Card>
    );
  const { stats, message: reportMessage } = reportSummary(data);
  const stale = data.endDate < reportWindow(new Date()).endDate;
  return (
    <Card
      title={title}
      aside={
        <Badge tone={stale ? "warn" : "info"}>{stale ? "Previous report" : "Read only"}</Badge>
      }
    >
      {control}
      <p className="text-sm">
        {property} · {data.startDate} – {data.endDate} PT · Imported {formatWhen(data.importedAt)}
      </p>
      {stats && (
        <>
          <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Object.entries(stats).map(([label, value]) => (
              <div key={label}>
                <p className="text-xs text-neutral-500">{label}</p>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            {(["queries", "pages"] as const)
              .filter((dimension) => data[dimension].length > 0)
              .map((dimension) => (
                <table key={dimension} className="w-full table-fixed text-left text-sm">
                  <thead>
                    <tr>
                      <th>Top {dimension}</th>
                      <th className="w-14 text-right">Clicks</th>
                      <th className="w-24 text-right">Impressions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data[dimension].map((row, i) => (
                      <tr key={i} className="border-t border-neutral-100">
                        <td className="break-all py-1.5 pr-2">{row.keys?.[0]}</td>
                        <td className="text-right">{row.clicks}</td>
                        <td className="text-right">{row.impressions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
          </div>
        </>
      )}
      {reportMessage && (
        <div className="mt-3 rounded-lg bg-neutral-50 p-3 text-sm">
          <p className="font-medium">{reportMessage}</p>
          <p className="mt-1">
            Engine 1 can still research buyer questions using Bright Data. Missing search history
            does not lower topic scores.
          </p>
          <p className="mt-1">
            The weekly import runs Sundays at 08:23 IST when Engine 1 is running. Compare the dates
            above with a custom range in Search Console.
          </p>
        </div>
      )}
      <p className="mt-3 text-xs text-neutral-500">
        Site-wide web search. Google may omit private queries. Scores are unchanged.
      </p>
    </Card>
  );
}
