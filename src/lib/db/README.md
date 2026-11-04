# lib/db

`client.ts` cached client, `collections.ts` typed collections, `indexes.ts` all indexes (source of truth), `settings.ts` runtime pause/caps.
Milestone M1+ adds one repository file per collection (`topics.repo.ts`, `runs.repo.ts`, ...): the only code that writes to a collection.
Rules: official driver only; conditional updates (`updateOne({_id, status: expected}, ...)`) instead of transactions; every document has `siteId`.
