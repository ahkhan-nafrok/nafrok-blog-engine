# M5 acceptance: Phase A through Inngest (local dev server, then cloud)

Goal: prove that the SAME pipeline that `npm run research:run` drives also runs correctly when Inngest drives it,
and that it is idempotent, resumable and safe. Nothing here changes pipeline code.

Tools: `npm run research:verify -- --run=<runKey>` (new, read-only) prints the run, the shortlist with clusters and the
integrity checks for ANY run, however it was started. `npm run env:check` validates the environment.

## 0. Before anything: environment

1. `npm run env:check` must print no FAIL. It now also fails when `SERP_PROVIDER` is not `brightdata` or the key is empty.
   Reason: the deps factory builds the SERP adapter at the start of EVERY step, so a wrong provider fails the whole run at step 1.
2. Vercel project settings must hold the same names as `.env.example` (production values): `SITE_ID`, `AZURE_OPENAI_ENDPOINT`,
   `AZURE_OPENAI_API_KEY`, `MODEL_WRITER`, `MODEL_LIGHT`, `MONGODB_URI`, `MONGODB_DB`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`,
   `SERP_PROVIDER=brightdata`, `SERP_API_KEY`, `SERP_ZONE`. (Cap seeds are not needed on Vercel: the caps live in the database.)

## 1. Use a dev database for these tests (ISS-09)

A new run key re-screens every keyword against the registry. On the production database the first seeds are already
registered, so a new key finds only duplicates (0 credits, 0 model calls). That proves the plumbing but exercises no
evidence, labelling or shortlist. On an empty dev database it exercises everything for about 10 to 20 credits.

1. In Atlas, give the engine's database user access to a second database (the user was created for one database only), for example `nafrok_blog_dev`.
2. `.env.local`: set `MONGODB_DB=nafrok_blog_dev`. Keep the Vercel value pointing at the production database.
3. `npm run db:init`, then
   `npm run settings:set -- engine1Paused=false monthlySpendCapUsd=2 weeklySerpCallCap=300 monthlySerpCallCap=2000`.
4. `npm run env:check`, `npm run db:ping`.

## 2. Local Inngest dev server

Terminal 1: `npm run dev`. Terminal 2: `npm run inngest:dev`. Open the dev UI (http://localhost:8288).
Check the function `engine1-weekly-research` is listed with both triggers (cron and event).

### Test A: a full run
Send event `engine1/research.requested` with data
`{ "runKey": "accept-m5-1", "maxSeeds": 3, "evidenceTopN": 6, "shortlistSize": 4 }`.

Expect in the dev UI: steps `start`, `plan`, `collect-seeds-0`, `collect-sources`, `label-0`, `evidence-targets`, `evidence-*`,
`score-shortlist`, `finish`; function output `{ "outcome": "finished", "status": "completed", "resumed": false }`.
Then: `npm run research:verify -- --run=accept-m5-1`. Expect `Run verified? YES`.
Compare with `npm run research:run -- --runKey=accept-m5-1`: it must answer `already_done`.

### Test B: idempotency
Send the SAME event again. Expect output `{ "outcome": "already_done" }` and no new credits:
`npm run serp:reconcile` week and month counters unchanged.

### Test C: pause and resume (dev database only)
Send a run with a new key, for example `accept-m5-2` with `maxSeeds: 6, evidenceTopN: 8, shortlistSize: 4`.
While it is between steps run `npm run settings:set -- engine1Paused=true`.
Expect: the next step that does work returns a stop; the run ends `stopped_paused` (verify prints the resume note).
Then `npm run settings:set -- engine1Paused=false` and send the same event again: it resumes and ends `completed`
with `resumed: true`, with no duplicate topics (verify: all checks PASS).

### Test D: a hard failure (optional; observe and paste, I have not predicted the result)
In the DEV `.env.local` only, break `AZURE_OPENAI_API_KEY` (change a character), restart `npm run dev`, send a run with a new
key and seeds that produce new candidates. Look at: how many times the function is retried, whether the run row ends `failed`
with exactly one `pipeline` error, and whether the dev UI shows the function failed after its retries. Then restore the key and
resend the same runKey: it should resume. Paste the dev UI view and the `research:verify` output.

## 3. Cloud (Vercel + Inngest Cloud)

1. Deploy (Patch 06 is on Vercel; Patch 07 and Patch 08 are optional there: they add scripts only, no pipeline change).
2. Inngest Cloud: sync the app URL (`https://<your-app>/api/inngest`). The function must appear with its cron.
3. To exercise evidence on the production database without waiting a week: append two real new seeds as seeds 11 and 12 in
   `config/engine-1/seeds.json`, bump its `version` to 2, deploy, then send `engine1/research.requested` with
   `{ "runKey": "cloud-1", "maxSeeds": 12, "evidenceTopN": 6, "shortlistSize": 4 }`. Seeds 1 to 10 are cached for 30 days, so only
   the two new seeds and their evidence cost credits.
4. `npm run research:verify -- --run=cloud-1` (point `.env.local` at the production database for this one read-only command).
5. Check on this first deployed run: did any evidence step take more than about 250 s (limit is 300 s on Hobby)? Did Phase B's
   redirect question get an answer? (`/goto` links cannot be tested until M8; note it.)

## 4. Monday's cron (2026-11-16 06:00 IST)

After it fires: `npm run research:verify` (latest run). Expect run key `weekly-2026-W47`. Because the same seeds are already
registered, it will most likely end `completed` with 0 topics, 0 credits and 0 model calls. That proves the schedule fired and
the function is wired; it does not exercise evidence.

## What to paste back
The function output from the dev UI for tests A to C, and the `research:verify` output for each run.
