import { afterAll, expect, it, vi } from "vitest";
import { getDb, closeClient } from "../helpers/integration-db";
import { importWeek, latestWeek } from "@/lib/db/search-console";

afterAll(closeClient);

it("isolates weekly reports by site and retries only incomplete imports", async () => {
  const db = await getDb();
  const sunday = new Date("2027-01-03T02:53:00Z");
  const next = new Date("2027-01-10T02:53:00Z");
  const totals = { ctr: 0.2, position: 5, impressions: 10, clicks: 2 };
  const rows = Array.from({ length: 8 }, (_, i) => ({ ...totals, keys: [String(i)] }));
  const read = vi.fn(async () => ({ totals, pages: rows, queries: rows, pageQueries: rows }));
  expect((await importWeek(db, "nafrok", sunday, read)).status).toBe("imported");
  expect((await importWeek(db, "nafrok", sunday, read)).status).toBe("already imported");
  expect(read).toHaveBeenCalledTimes(1);
  await expect(
    importWeek(db, "nafrok", next, async () => {
      throw Error("offline");
    }),
  ).rejects.toThrow("offline");
  const last = await latestWeek(db, "nafrok");
  expect(last?.endDate).toBe("2026-12-30");
  expect(last?.queries).toHaveLength(5);
  expect(last?.pageQueries).toBeUndefined();
  expect(await latestWeek(db, "other")).toBeNull();
  await importWeek(db, "nafrok", next, read);
  expect((await latestWeek(db, "nafrok"))?.endDate).toBe("2027-01-06");
  expect(await db.collection("searchConsoleWeekly").countDocuments()).toBe(2);
});
