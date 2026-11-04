# Architecture (Engine 1 stage)

## Layers, top to bottom. A layer may import only from layers below it.

```
src/app/            Next.js routes, admin UI, API handlers       (framework layer)
src/inngest/        Workflow wrappers: schedule, events, retries (runtime layer)
src/engines/*       Engine logic, plain TypeScript               (domain layer)
src/tools/*         Registry, SERP, sitemap, feeds adapters      (domain layer)
src/lib/*           ai, db, config, env, ratelimit, spend, ids   (infrastructure layer)
src/schemas/        Zod schemas and inferred types               (contracts; imported by everyone)
config/             Versioned JSON content (seeds, thresholds)   (data, validated by src/schemas/config.ts)
```

Enforced by ESLint (`npm run lint`):
- `engines/` and `tools/` cannot import `openai`, `ai`, `@ai-sdk/*`, `mongodb` (type imports allowed), `next`, `inngest`, `@/app`, `@/inngest`.
- Only `src/lib/ai` and `scripts/` may import a model SDK.
- `engines/research` cannot import another engine. The Topic Packet is the only handoff.

## Where state lives

| What | Where | Why |
|---|---|---|
| Seeds, exclusions, thresholds, limits, feeds, competitors | `config/engine-1/*.json` (git) | Versioned, reviewable, stored on each run as `configVersions` |
| Pause switch, spend cap, SERP caps | MongoDB `config` collection (`settings:<siteId>`) | Must change without a deploy. Unset cap = zero (fail closed). Starts paused |
| Topics (the Registry) | `topics`, unique `(siteId, normKey)` | Uniqueness enforced by the database |
| Screened-out candidates | `screenings` | Rule R10 without polluting the unique normKey index |
| Runs | `researchRuns`, unique `(siteId, runKey)` | Idempotent weekly run |
| Packets | `topicPackets`, unique `(topicId, packetVersion)` | Versioned handoff |
| Model usage | `usageLogs` | Spend meter reads this |

## Data flow
```
config + seeds -> collect -> normalize/dedupe -> registry check -> rule filters   (code only)
   -> Luna label (batches of 20) -> evidence (top 25, SERP) -> score/rank -> shortlist 15
   -> HUMAN approves -> Phase B: SERP headings -> one brief call -> Quality Gate Q1..Q12 -> Topic Packet
```

## Naming
Files kebab-case. Types PascalCase. Zod schema and its type share a name (`TopicDoc`). One repository file per collection.
Milestone tags (M1..M9) in folder READMEs map to `docs/03-engine-1-research-setup-and-build.md` Part C.
