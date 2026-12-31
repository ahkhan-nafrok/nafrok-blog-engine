import type { Db } from "mongodb";
import { property, reportWindow, type Report } from "@/engines/research/search-console";

type Snapshot = Report &
  ReturnType<typeof reportWindow> & {
    _id: string;
    siteId: string;
    property: string;
    importedAt: Date;
  };

const snapshots = (db: Db) => db.collection<Snapshot>("searchConsoleWeekly");
const key = (siteId: string, endDate: string) => [siteId, property, endDate].join(":");

export async function importWeek(
  db: Db,
  siteId: string,
  at: Date,
  fetchWeek: (dates: ReturnType<typeof reportWindow>) => Promise<Report>,
) {
  const dates = reportWindow(at);
  const _id = key(siteId, dates.endDate);
  const store = snapshots(db);
  if (await store.findOne({ _id }, { projection: { _id: 1 } }))
    return { status: "already imported", ...dates };
  const report = await fetchWeek(dates);
  // All four queries must succeed before this single atomic write. The default
  // unique _id index covers retries, including duplicate Inngest invocations.
  const result = await store.updateOne(
    { _id },
    {
      $setOnInsert: { siteId, property, ...dates, ...report, importedAt: new Date() },
    },
    { upsert: true },
  );
  return {
    status: !result.upsertedCount ? "already imported" : report.totals ? "imported" : "no data",
    ...dates,
  };
}

export async function latestWeek(db: Db, siteId: string) {
  return snapshots(db).findOne(
    {
      _id: { $gte: key(siteId, "0000-01-01"), $lte: key(siteId, "9999-12-31") },
      siteId,
      property,
    },
    {
      sort: { _id: -1 },
      maxTimeMS: 1500,
      projection: { pageQueries: 0, pages: { $slice: 5 }, queries: { $slice: 5 } },
    },
  );
}
