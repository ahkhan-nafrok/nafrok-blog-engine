# tools/registry (Topic Registry)

Code only, no AI. `normalize`, `similarity`, `checkCandidate` implement rules R1 to R9.
`screenAndRegister` (screen.ts) is steps A3 and A4: dedupe inside the batch, screen against the registry, register survivors, and write every screening (R10).

- RESURFACE updates the existing topic document (unique `(siteId, normKey)` index); it never inserts a second one.
- `label_failed` topics are labelled again, not rejected as duplicates.
- Re-running the same `runId` is safe: already registered topics are returned with origin `already_registered`.
- `MongoTopicStore.expireStaleCandidates` moves old untouched candidates to `expired` so they cannot block a keyword forever.
