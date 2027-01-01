# nafrok-blog-engine

Research, writing, SEO and publishing for nafrok.com. See [database isolation and rollout](docs/stabilization.md) before running jobs or deploying.

See [weekly Search Console setup](docs/search-console.md) for optional, read-only Engine 1 analytics.

## Weekly discovery without Search Console history

A full manual or scheduled Engine 1 run uses 21 fixed seed questions. Three extra searches rotate through ERP, CRM and website buyer problems every Monday UTC. Up to nine more follow relevant Google related searches or People Also Ask questions observed within 48 hours. Each follow-up contributes at most three suggestions to normal screening. The probe itself earns no trend credit. Only comparable fixed panels can indicate week-over-week growth. This is a visibility signal, not a traffic forecast.

The dashboard shows first-attempt follow-up credits and distinct suggestions before registry screening. The run total includes retries. With current settings a full pass plans at most 21 + 12 + 45 = 78 queries before retries and cache reuse. Discovery checks remaining credits before each batch, allowing for the evidence target, shared retry tier and 45 credits of headroom for briefs under the shared weekly and monthly limits. These are capacity checks, not an exclusive reservation against concurrent work. The small test skips expansion. To disable it for full runs, set `expansion.maxQueries` to 0 in `config/engine-1/seeds.json`, increment the file version, validate and redeploy.

## Stack (exact versions in package.json)

Node 22.13+, Next.js 16.5.3 (App Router), React 19.3.1, TypeScript 6.0.3, Tailwind 4.3.4, Zod 4.6.7, MongoDB driver 7.10.1,
Inngest 4.26.2, openai 7.47.0, parse5 8.1.1, fast-xml-parser 5.12.2, Vitest 5.1.0, ESLint 10.17.0.

## First run (milestone M0)

```bash
nvm use                      # or install Node 22.13+
npm ci
cp .env.example .env.local   # fill in values
npm run check                # typecheck + lint + unit tests (no network needed)
npm run config:check         # validates config/*.json
npm run env:check            # which variables are valid or missing (never prints values)
npm run db:ping              # Atlas reachable
npm run db:init              # indexes + paused, fail-closed runtime settings
npm run smoke:azure          # Terra and Luna: plain, JSON, strict schema (decides D1)
npm run dev                  # app on :3000, health at /api/health
npm run inngest:dev          # second terminal; send event "engine/ping" in the dev UI
```

Integration tests use a dedicated loopback MongoDB instance on port 27179. See [local verification](docs/stabilization.md).

## Rules

- Secrets only in `.env.local` (git-ignored). Rotate any key that appears in chat, screenshots or commits.
- Engines and tools never import a model SDK, the raw Mongo driver or the framework (ESLint enforces it).
- Nothing reaches Engine 2 without the Quality Gate and human approval.
