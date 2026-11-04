# nafrok-blog-engine

Background blog-production engine for nafrok.com with a private admin dashboard. **Stage: Engine 1 (research and topic brief).**
Engines 2 to 4 exist as empty folders. Design docs are in `docs/` (01, 02, 03), structure in `docs/architecture.md`, open choices in `docs/decisions.md`.

## Stack (exact versions in package.json)

Node 22.12+, Next.js 16.4.4 (App Router), React 19.3.1, TypeScript 6.0.3, Tailwind 4.3.4, Zod 4.6.7, MongoDB driver 7.8.0,
Inngest 4.26.2, openai 7.47.0, cheerio 1.2.0, fast-xml-parser 5.11.2, Vitest 5.1.0, ESLint 10.14.0.

## First run (milestone M0)

```bash
nvm use                      # or install Node 22.12+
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

Integration tests need a database whose name contains `test`: set `MONGODB_DB=nafrok_engine_test` and run `npm run test:db`.

## Rules

- Secrets only in `.env.local` (git-ignored). Rotate any key that appears in chat, screenshots or commits.
- Engines and tools never import a model SDK, the raw Mongo driver or the framework (ESLint enforces it).
- Nothing reaches Engine 2 without the Quality Gate and human approval.
