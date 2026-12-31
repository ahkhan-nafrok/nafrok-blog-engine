# Engine 1 rollout and database isolation

## Before deployment

1. Leave production on its existing database. Confirm its actual name and cluster in Vercel Production and Atlas. Check that the production user has access to only that database. Never rename or copy it as part of this release.
2. Create separate database users scoped to `nafrok_engine_dev` for local development and `nafrok_engine_preview` for Vercel Preview. Set each environment's `MONGODB_URI` and `MONGODB_DB` accordingly. Use separate Inngest environments and avoid production webhook credentials in local and preview jobs. Keep the Vercel system variable `VERCEL_ENV` available. Production builds outside Vercel use `NODE_ENV=production`. Local scripts without that setting require a name ending in `_dev`. A name check cannot replace scoped credentials.
3. In development only, run `npm run env:check`, `npm run db:ping`, `npm run db:init`, `npm run seo:db-init` and `npm run pub:db-init`. Verify the new environment is paused before enabling any job. A fresh database will have no production articles. Keep the live database out of local scripts.
4. Confirm a current production backup and rehearse restoration to a separate restricted environment. If snapshots are unavailable, pause jobs and editing, let outstanding writes finish and use MongoDB Database Tools with a read-only source and an encrypted backup destination. Restore under a new name without dropping existing data. Compare collection counts, unique indexes, article revision pointers, SEO packet IDs and published snapshot IDs. Verify that public reads resolve the same published versions before considering a cutover. The synthetic rehearsal below does not back up production.
5. Check existing brief pointers with this read-only aggregation in the intended database. Review any returned IDs before deployment. A missing pointer blocks the writer. Never infer approval from the highest numbered packet.

```js
db.topics.aggregate([
  { $match: { siteId: "nafrok", status: { $in: ["queued", "brief_ready"] } } },
  { $lookup: {
    from: "topicPackets",
    let: { topic: "$_id", site: "$siteId", version: "$brief.packetVersion" },
    pipeline: [
      { $match: { $expr: { $and: [
        { $eq: ["$topicId", "$$topic"] }, { $eq: ["$siteId", "$$site"] },
        { $eq: ["$packetVersion", "$$version"] }
      ] } } },
      { $project: { _id: 1 } }
    ],
    as: "matches"
  } },
  { $match: { $or: [
    { "brief.outcome": { $ne: "ready" } }, { "brief.packetVersion": { $exists: false } },
    { $expr: { $ne: [{ $size: "$matches" }, 1] } }
  ] } },
  { $project: { _id: 1, status: 1, "brief.packetVersion": 1 } }
])
```

6. Deploy between runs after in-flight research and writing have finished. Re-sync the Inngest app and confirm `engine1-brief-delivery` is registered. Refresh open dashboard tabs. A stale brief form cannot approve a replacement packet. New approvals persist a delivery marker in the same write. Every 15 minutes the recovery job retries up to five pending events older than a minute using the original event IDs. It respects pause and leaves failed briefs and sent-back briefs for manual review. Older approvals without a marker retain the existing Make brief action.

## Local verification

Use a throwaway MongoDB 8 instance listening only on loopback. For example, with Docker installed run this in a separate terminal and stop it with Ctrl+C when finished.

```sh
docker run --rm -p 127.0.0.1:27179:27017 mongo:8.0
```

Run `npm run check`, `npm run config:check`, `npm run test:db` and `npm run build`. The database suite uses random per-file databases on port 27179 and ignores application credentials. The handoff test starts from a fixture Topic Packet, uses the real approval and writer stores, scripted model output, SEO preparation and the publisher input checks. No public post is created. CI also runs the database suite.

With mongodump and mongorestore on PATH, run `npm run db:rehearse`. It creates synthetic collections and indexes, dumps to an in-memory archive, restores to a different random local database, compares documents and indexes and removes only its two generated databases.

## Scoring and calibration

The existing 100-point model retains 30 for relevance, 20 for intent, 20 for evidence, 15 for competition and 15 for business value. Fresh suggestions use at most six of the evidence points. A matching service term and relevance of 4 or 5 are required. Navigational intent earns no boost. Measured topics still rank first and the two-per-cluster cap remains.

| Observation in related searches or People Also Ask | Maximum extra evidence points |
| --- | ---: |
| One seed in the past 48 hours | 2 |
| At least two distinct seeds | 4 |
| At least two seeds and more than the previous comparable week | 6 |

Each seed counts once per normalized term. The first week establishes a baseline. A different seed panel or changed site, seed or threshold version disables growth credit. Old cache entries can delay the first comparison. The seed TTL is five days for new entries. Existing spend and query limits remain in force. Short and unreadable result sets earn fewer competition points. A suggestion measures search-result visibility, not search volume, click potential or conversion probability.

For four weekly runs, review shortlisted and rejected samples using the existing review export and import scripts. Compare the proportion judged relevant, approvals, distinct service areas, thin-evidence holds and SERP calls. Keep a dated copy of the configuration with each comparison. Only evaluate traffic after publication using equivalent observation windows. Do not infer a ranking improvement from approval rates alone.

## Rollback

To disable suggestion points, set `scoring.suggestionPoints` to 0 in `config/engine-1/thresholds.json`, increment its version, validate and redeploy. This preserves approval checks. To reverse seed and cache changes, restore their previous values with new config versions. If a handoff fails, pause affected jobs, record pending topic IDs and compare the reviewed versions before resuming. A full code rollback also removes version checks and delivery retries. Drain pending deliveries first and re-sync Inngest after rollback. No collection migration or production data deletion is needed.
