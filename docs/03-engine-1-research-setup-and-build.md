# Engine 1: Research and Topic Brief — Setup and Build Guide

**Stage file 03 of 06** · Draft v0.1 · 2026-11-03
**Attach in a new chat together with:** `01-nafrok-blog-engine-design.md` and `02-resources-and-infrastructure.md`, then paste the **Stage Log** from the bottom of this file.
**Legend:** **[DECIDED]** agreed · **[RECOMMENDED]** Claude's suggestion · **[PENDING]** needs a decision or measurement · **[OPT]** optimization added by Claude · *provisional* = placeholder, not measured · **verify** = confirm on the vendor's own page.

---

## 0. How this stage file works

- Work **top to bottom**. Part A is project setup, Part B is the engine design, Part C is the build checklist in milestones, Part D is the exit test.
- Tick a box only when its **"done when"** line is true.
- Do not start `04` (Engine 2) until Part D is complete.
- Update the Stage Log (Part F) at the end of every working session. That is what you paste into the next chat.

---

## 1. Why Engine 1 is the fragile one

This is a **garbage in, garbage out** system.

- Engine 2 only *writes*. It does not check whether a topic is a good topic, whether the keywords are right, or whether the facts in the brief are true. It trusts the brief.
- Engine 3 only fills SEO fields for whatever the brief and article say.
- Engine 4 catches formatting, completeness and rule violations. It cannot tell that the article answers the wrong question.

So **a weak topic, a weak keyword set, a vague description or an invented number in Engine 1 passes through every later engine as confidently written, well-formatted content.** Engine 1 must be built slowly, tested on real data, and guarded by hard gates.

**The rule: nothing reaches Engine 2 unless it passes the Engine 1 Quality Gate (section B11) and a human has approved the topic.**

**The five locks that keep Engine 1 honest**
1. **Source provenance:** every candidate records which source suggested it and when.
2. **Code before models:** deterministic filters, dedupe and exclusions run *before* any model sees a candidate.
3. **Topic Registry:** a code tool decides duplicates and cannibalization; the model never sees past blogs.
4. **Evidence ledger:** every metric is stored with source and date. A model is never a source of numbers. Anything unmeasured is stored as `"not measured"`.
5. **Quality Gate plus human preview:** a packet is checked by code and then read by you before Engine 2 may use it.

---

## 2. Scope of Engine 1

**Engine 1 does:** discover keyword and topic opportunities, spot trending and regulatory topics, filter and rank them, wait for your approval, then produce a **Topic Packet**: topic, description, keywords, what to cover, what to avoid, sources.

**Engine 1 does not:** write articles, write SEO metadata, approve its own topics, invent search volume or difficulty, or keep any previous blog in its context.

**Models used:** gpt-6-luna for labelling; Phase B brief starts on gpt-6-luna and moves to gpt-6.1-terra only if brief quality fails your review **[PENDING test]**.

---

## Part A: Setup checklist

### A1. Status carried over from file 01
- [x] Google Search Console verified
- [x] Bing Webmaster Tools verified, sitemap submitted
- [x] Google account ready
- [x] Google Ads account set up (no campaign)
- [ ] Search Console queries exported *(do while building)*
- [ ] Competitor list and sitemap URLs *(do while building)*
- [ ] Category and tag taxonomy *(do while building)*

### A2. Your computer
- [ ] Install the current **Node.js LTS** (check nodejs.org for which version is LTS today). *Done when:* `node -v` and `npm -v` print versions.
- [ ] Install **Git**; set your name and email. *Done when:* `git --version` works.
- [ ] Editor: VS Code (or your choice) with ESLint and Prettier extensions.
- [ ] MongoDB Compass (optional, to look inside the database).
- [ ] A password manager or a secure note for keys. Never keep keys in this repo.

### A3. Repository
- [ ] Create a **new, separate repository** named `nafrok-blog-engine` (not the nafrok.com repo). Private.
- [ ] Add a `.gitignore` that ignores `.env*` (except `.env.example`), `node_modules`, `.next`.
- [ ] Create `docs/` and copy files 01 to 06 into it.
- *Done when:* the repo exists locally and on GitHub, and `git status` shows `.env.local` is ignored.

### A4. Scaffold the Next.js app
- [ ] In an empty folder run `npx create-next-app@latest` and choose: TypeScript **yes**, ESLint **yes**, Tailwind **yes**, App Router **yes**, import alias `@/*`. (Use the latest stable Next.js and Tailwind v4 that the generator gives you.)
- [ ] Run `npm run dev`. *Done when:* the starter page loads at localhost:3000.
- [ ] Commit: "chore: scaffold".

### A5. Install packages
Install only what Engine 1 needs. One group at a time, committing after each.

| Group | Packages | Why |
|---|---|---|
| Core | `zod` | Validate all inputs, outputs and config |
| Database | `mongodb` | Official driver (do not add Mongoose) |
| Workflow | `inngest` | Schedules, events, retries |
| Model access | **one of:** `openai` **or** `ai` + `@ai-sdk/azure` | See decision D1 below; do not install both |
| Reading the web | `cheerio`, `fast-xml-parser` | HTML headings; sitemap and RSS |
| Text helpers | `stemmer` (or write simple suffix stripping) | Registry normalization |
| Dev | `typescript`, `vitest`, `tsx`, `@types/node` | Tests and scripts |

**D1 (decision, make in milestone M2):** how to talk to Azure.
- Option 1 **[RECOMMENDED to try first]:** the standard `openai` package pointed at your Azure **OpenAI v1 endpoint** (the one ending in `/openai/v1` on the Foundry home page).
- Option 2: the Vercel AI SDK with its Azure provider.
- Rule: try Option 1 in the smoke test. If structured output works with Terra and Luna, keep it. Otherwise switch to Option 2. Either way the rest of the code only sees our own adapter.

- *Done when:* `npm ls` shows the packages and the app still starts.

### A6. Environment variables
- [ ] Create `.env.example` listing **names only** (no values), and `.env.local` with real values.
- [ ] Names needed for Engine 1:

```
AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY
MODEL_WRITER=gpt-6.1-terra
MODEL_LIGHT=gpt-6-luna
MONGODB_URI, MONGODB_DB
INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY      (production only; not needed locally)
SERP_PROVIDER, SERP_API_KEY
MONTHLY_SPEND_CAP_USD, WEEKLY_SERP_CALL_CAP
```

- [ ] Rule: if a key is ever pasted into chat, a screenshot or a commit, **rotate it**.
- *Done when:* a tiny script can read each variable without printing it.

### A7. MongoDB Atlas
- [ ] Create a project and a **free shared cluster**; pick an India-near region if offered *(verify)*.
- [ ] Create a **dedicated database user** for the engine with access to one database only.
- [ ] Network access: decide the allowlist approach **[PENDING]**. For local work, allow your current IP.
- [ ] Put the connection string in `.env.local`.
- [ ] Write a connection test script (one `ping`). *Done when:* it succeeds.
- [ ] Note the free-tier limits and backup situation *(verify)*; plan a manual export routine.

### A8. Inngest (local)
- [ ] Add the Inngest client and the `/api/inngest` route in the Next.js app.
- [ ] Run the local Inngest dev server in a second terminal (`npx inngest-cli@latest dev`).
- [ ] Create one test function that logs a message and trigger it.
- *Done when:* the test function run appears in the dev server dashboard.

### A9. Azure smoke test (before any engine code)
- [ ] Confirm the **deployment names** for Terra and Luna exactly as shown in the portal.
- [ ] Script: send a tiny prompt to each model; print the answer and the **token usage**.
- [ ] Script: ask each for a small **JSON object** and validate it with Zod. *Done when:* both return valid JSON.
- [ ] Record: response time, input and output tokens, any errors.
- [ ] If a deployment returns a quota or access error, stop and fix that first (see file 02, section 2.4).

### A10. TPM and RPM settings (do right after the smoke test)
See section B13 for the method and worked example.
- [ ] Open each deployment's **Details** and note its current TPM limit.
- [ ] Set TPM and RPM to the values worked out in B13, not the maximum.
- [ ] Create an Azure **budget alert** in Cost Management.
- *Done when:* both deployments show the limits you chose, and a test confirms a call still succeeds.

### A11. Search data providers
- [ ] **Choose the SERP provider** **[PENDING]**: read the vendor's own pricing page for the free tier, the monthly quota, and any hourly cap. Record the numbers in the Stage Log.
- [ ] Make **one** search call from a script and save the raw response as a test fixture.
- [ ] Export your Search Console queries as a CSV (Performance report). Bing: open Keyword Research by hand on three seed terms and note whether it is useful.
- [ ] Google Ads: open Keyword Planner, run one seed, confirm you see volume ranges.

### A12. Safety switches
- [ ] A config flag `engine1.paused` that stops all Engine 1 jobs.
- [ ] A spend cap and a SERP call cap in config (numbers from the Stage Log).
- *Done when:* toggling the flag stops a test job.

### A13. Folder structure (create now, fill as you build)

```
nafrok-blog-engine/
├── app/
│   ├── (admin)/
│   │   ├── dashboard/
│   │   ├── topics/              <- Engine 1 shortlist and packet preview
│   │   ├── articles/            <- Engine 4
│   │   ├── audits/              <- Engine 4
│   │   └── monitoring/          <- Engine 4 (spend, usage, jobs)
│   ├── api/
│   │   ├── inngest/route.ts
│   │   └── topics/
│   └── login/
├── config/                      <- versioned config files (see B3)
│   ├── seeds.json
│   ├── exclusions.json
│   ├── services-map.json
│   ├── thresholds.json
│   ├── limits.json
│   ├── feeds.json
│   ├── competitors.json
│   └── heavy-domains.json
├── inngest/
│   ├── client.ts
│   └── functions/
├── lib/
│   ├── ai/                      <- provider adapter, usage logging, limiter
│   ├── db/                      <- client, collections, indexes
│   ├── validation/              <- Zod schemas
│   ├── tools/
│   │   ├── registry/            <- Topic Registry (duplicate rules)
│   │   ├── serp/                <- search adapter
│   │   ├── sitemap/             <- sitemap and page reader
│   │   ├── feeds/               <- RSS reader
│   │   ├── spend/               <- spend meter and cap
│   │   └── ratelimit/           <- limiter and backoff
│   └── engines/
│       ├── research/            <- Engine 1 (build now)
│       ├── writer/              <- Engine 2 (empty for now)
│       ├── seo/                 <- Engine 3 (empty for now)
│       └── audit/               <- Engine 4 (empty for now)
├── scripts/                     <- smoke tests and manual tools
├── tests/
│   └── fixtures/                <- saved SERP and model responses
├── docs/                        <- files 01 to 06
├── .env.example
└── README.md
```

- [ ] Create the folders and add a one-line `README.md` in each `engines/*` folder saying what it will do.

---

## Part B: Engine 1 design specification

### B1. Objective
For each weekly run, produce a shortlist of well-evidenced topics for Indian SMEs; for each approved topic, produce a complete Topic Packet that Engine 2 can write from without guessing.

### B2. Topic types
Every candidate is tagged with one type, because they are handled differently:

| Type | Source | Special handling |
|---|---|---|
| `evergreen` | Seed expansion, SERP related searches | Default |
| `trending` | Feeds, competitor new posts, manual Trends notes | `timeSensitive: true`, `expiresAt` set; should be written and published quickly |
| `regulatory` | Allowlisted official or industry feeds | Needs a **primary source URL**; `needs_primary_source` flag until supplied |
| `customer-question` | Your seed list | Highest business value weight |
| `search-console` | Your own query export | Existing impressions; low-effort wins |

### B3. Config files (versioned in the repo for V1)

| File | Contents |
|---|---|
| `seeds.json` | Seed phrases (10 to 25), each with a type and optional priority |
| `exclusions.json` | Words and topics NAFROK will not cover |
| `services-map.json` | NAFROK services (ERP, CRM pipelines, CRM tools, system design, web development) each with allow terms; plus deny terms |
| `thresholds.json` | Registry similarity thresholds, scoring weights, minimums (all versioned) |
| `limits.json` | Per-call token ceilings, call spacing, retry limits, weekly call caps |
| `feeds.json` | Allowlisted RSS/Atom sources with a type tag |
| `competitors.json` | Competitor names and sitemap URLs |
| `heavy-domains.json` | Large brands and aggregators used by the competition proxy |

Each file carries a `version` field; every research run stores the versions it used.

### B4. Data model (Engine 1 part)

**`researchRuns`:** id, siteId, trigger (schedule or manual), startedAt, endedAt, status, config versions, counts per step (found, deduped, rejected by each rule, labelled, shortlisted), SERP calls used, tokens and cost, errors.

**`topics`** (the Topic Registry):
```
id, siteId, displayKeyword, normKey, slug (proposed), clusterKey
type, intent, funnelStage, angle (one line)
sources[] (sourceName, url, seenAt)
evidence[] (kind, value, source, retrievedAt)       // value may be "not measured"
relevance (1 to 5) + relevanceReason
competitionProxy (number, method, heavyDomainCount)
score, scoreBreakdown[], scoreReasons[]
verdict (registry result), status, statusHistory[]
timeSensitive, expiresAt
researchRunId, createdAt, updatedAt
```
Statuses: `candidate`, `shortlisted`, `approved`, `brief_ready`, `queued`, `written`, `published`, `rejected`, `deferred`, `expired`.

**`topicPackets`:** see B10. One packet per approved topic; versioned.

**`usageLogs`:** per model call: stage, model, input tokens, output tokens, estimated cost, duration, status, topicId or runId.

### B5. Phase A: weekly discovery (step by step)

| Step | Action | Code or model | On failure |
|---|---|---|---|
| A1 | Load config; check `paused` flag and spend and SERP caps | code | stop run, record reason |
| A2 | Collect raw candidates: seed expansion via SERP, competitor sitemap titles (new since last run), allowlisted feeds, imported Search Console queries, any manual notes | code | skip the failing source, continue, record |
| A3 | Normalize and dedupe inside the batch | code | |
| A4 | Registry check (rules R1 to R10 in file 01) | code | |
| A5 | Rule filters: exclusions, allow and deny terms, language, geography | code | |
| A6 | Label survivors: intent, funnel stage, angle, relevance 1 to 5 with reason | **Luna**, batches of up to 20 strings | retry once on invalid JSON, then mark candidates `label_failed` (not guessed) |
| A7 | Evidence for the top N (default 25): SERP top 10 domains, titles, features, content types | code + SERP | skip candidate if quota is out |
| A8 | Score and rank, store breakdown and reasons | code | |
| A9 | Write shortlist (default 15) and run summary | code | |

The shortlist then waits for **human approval** (B12).

### B6. Source adapters (interfaces)
- **Search adapter:** `search(query, country, language)` returns `{organicResults[{position, title, url, domain, snippet}], relatedSearches[], peopleAlsoAsk[], features[]}`. Provider-specific code stays inside the adapter, so the provider can change.
- **Sitemap reader:** `readSitemap(url)` returns `{urls[{loc, lastmod}]}`; extract titles from pages only when needed; respect robots.txt; at most about 1 request per second per domain; identify with a clear user agent.
- **Feed reader:** `readFeed(url)` returns `{items[{title, link, publishedAt}]}`; titles and dates only.
- **Manual import (first):** the dashboard accepts a pasted CSV (Search Console queries), plus free-text fields for Bing keyword notes, Trends notes and a Keyword Planner volume range. **[OPT]** Import by file first. The Search Console API (which needs sign-in setup) can come later.

### B7. Topic Registry tool
Rules R1 to R10 are defined in file 01, section 6.5. For the build, add:

- **Normalization recipe:** lowercase, remove punctuation, collapse spaces, remove stopwords (list in config), stem simple suffixes, sort tokens, join with a space = `normKey`.
- **Similarity:** token-set Jaccard (shared tokens divided by all distinct tokens).
- **Output only:** `{verdict, ruleId, matchedTopicIds, similarity}`.
- **Unit tests (write before the tool):** exact duplicate, reordered words, plural vs singular, 0.79 vs 0.80 boundary, rejected-within-90-days, deferred-resurfacing, in-flight topic, unrelated topic. Each test is an input and an expected verdict.

### B8. Labelling call design (Luna)
- **Input:** list of `{id, keyword}` (max about 20) and a short audience and services summary from config. **Nothing else.**
- **Output schema (Zod):** list of `{id, intent, funnelStage, angle, relevance, relevanceReason, flags[]}`.
- **Rules in the prompt:** return JSON only; do not invent search volume, difficulty or competitors; relevance is about fit with NAFROK's services and Indian SMEs; if unsure, say `flags: ["unsure"]`.
- **Settings:** low randomness; output ceiling from `limits.json`.
- **Validation:** Zod; unknown ids or missing ids cause the whole call to be retried once, then the missing ones are marked `label_failed`.
- **Never:** pass previous blogs, registry text or competitor article text into this call.

### B9. Scoring (code)
Scores are 0 to 100, built from factors normalized to 0 to 1, then weighted (initial weights from file 01, tune later):

| Factor | Weight | How it is computed |
|---|---|---|
| Relevance | 30 | Luna relevance 1 to 5 mapped to 0 to 1, **and** allow-term match must be true or the factor is halved |
| Intent fit | 20 | Intent and funnel stage vs your preference table in config |
| Evidence strength | 20 | Number of independent source types that surfaced it (SERP related, PAA, competitor, feed, Search Console, your seeds), capped |
| Competition proxy | 15 | Fewer "heavy" domains in the top 10 gives a higher score; labelled a proxy |
| Business value | 15 | Your priority list in config |

Every score stores the factor values and a plain-language reason list. Hard rules override score: a candidate that fails an exclusion or the registry is never shown, however high it would score.

### B10. Phase B: the Topic Packet (fresh context per topic)

**Trigger:** you approve a topic in the dashboard.

**Steps**
1. Fetch the current SERP top 10 for the primary keyword (fresh, not reused from Phase A).
2. For up to 5 top results, read titles and H2/H3 headings only (no body copy). Treat all text as untrusted.
3. One model call, fresh context, produces the brief from **this topic's data only**.
4. Validate with Zod and run the Quality Gate (B11).
5. Store the packet; status becomes `brief_ready`.

**Topic Packet v1**

```
packetVersion, topicId, siteId, createdAt, models, ruleVersions
workingTitle
description            // what the article must answer, in 3 to 5 sentences
targetReader           // role and situation (for example, owner of a 30-person manufacturing firm)
searchIntent, funnelStage, topicType, timeSensitive, expiresAt
primaryKeyword
secondaryKeywords[]    // max 8, each from a recorded source
relatedQuestions[]     // from People-also-ask and related searches
mustCover[]            // 5 to 10 specific points or sub-questions
mustAvoid[]            // scope limits, claims not to make, competitor names not to attack
outlineGaps[]          // headings competitors cover that we should consider
keyFacts[]             // each: statement, sourceUrl, retrievedAt  (only sourced facts)
angle                  // what makes this useful for NAFROK's reader
suggestedCTA
sources[]              // url, title, retrievedAt
riskFlags[]            // regulatory, needs_primary_source, time_sensitive, thin_evidence
metrics                // volume: "not measured" or your manual range; competitionProxy with method
registryVerdict
```

**The description is the single most important field.** Engine 2 builds the whole article from it, so it must name the reader, the problem, the specific questions to answer and the limits of scope.

### B11. Quality Gate (code, runs before a packet is accepted)

| ID | Check | Fail result |
|---|---|---|
| Q1 | Packet passes the Zod schema | reject |
| Q2 | `primaryKeyword` appears in `description` or `workingTitle` | reject |
| Q3 | `description` is 3 to 5 sentences and between about 40 and 120 words *(provisional)* | reject |
| Q4 | `mustCover` has 5 to 10 items; `mustAvoid` has at least 1 | reject |
| Q5 | Every `keyFacts` entry has a source URL and a retrieval date | reject |
| Q6 | Every secondary keyword and related question traces to a recorded source | reject |
| Q7 | No number in the description or `mustCover` that is missing from `keyFacts` or `evidence` | reject |
| Q8 | At least 2 independent source types in `sources` *(provisional)* | reject, or mark `thin_evidence` for human decision |
| Q9 | Registry re-check is clean | reject |
| Q10 | `regulatory` topics have a primary source URL | reject |
| Q11 | `trending` topics have an expiry and the source is within the freshness window (default 14 days) | reject |
| Q12 | No prompt-injection patterns in stored text (instructions addressed to a model) | reject |

A rejected packet goes back to `approved` with a reason; it is **never** regenerated automatically in a loop. At most one automatic retry for a purely technical failure; otherwise it waits for you.

### B12. Human approval screens (minimal for V1)
- **Shortlist view:** keyword, type, intent, angle, score and reasons, evidence list, competition proxy, volume ("not measured" or your range), source list; buttons approve, reject, defer; a note field.
- **Packet preview:** read the description, `mustCover`, `mustAvoid`, keywords and sources; approve for writing, edit fields, or send back. **[OPT]** This preview is your last control before Engine 2 spends money.

### B13. TPM and RPM settings and the rate-limit design

**Definitions:** **TPM** = tokens per minute and **RPM** = requests per minute on a model deployment. Azure's Global Standard deployments let you set a TPM limit and tie RPM to it (commonly about 6 requests per minute per 1,000 TPM; confirm in the portal because it can differ by model).

**Method to size a deployment**
1. Take the largest call in the stage: input ceiling + output ceiling (from `limits.json`).
2. Decide how fast calls happen: with **concurrency 1** and a **minimum gap of G seconds** between calls, calls per minute ≤ 60 / G.
3. Peak TPM ≈ (largest call tokens) x (calls per minute).
4. Set the deployment TPM a little above that peak, **not at the maximum**. Set RPM from the portal's ratio, or lower if the portal allows.

**Worked example (provisional, replace with measured tokens)**
- Luna labelling: 4k input + 2k output = 6k tokens per call. Gap = 10 seconds, so at most 6 calls per minute. Peak about 36k TPM.
- Phase B brief: 12k + 3k = 15k tokens. Gap = 15 seconds, at most 4 per minute. Peak about 60k TPM, but this call happens rarely.
- The Luna deployment is shared by Engines 1 and 3, so size it for the larger peak and rely on concurrency 1 so they never overlap.
- If the portal only lets you set less than the peak, **increase the gap** instead of the limit.

**Layers (outermost to innermost)**

| Layer | Setting (provisional) |
|---|---|
| Azure deployment | TPM and RPM from the method above |
| App concurrency | 1 model call in flight, per workflow; Engine 1 and Engine 2 never run at once |
| Call spacing | Minimum gap between calls from `limits.json` (start at 10 seconds) |
| Per-call ceilings | `max_output_tokens` and an input size check; reject an oversized prompt instead of sending it |
| Retries | At most 3 attempts for temporary errors (429, 5xx, network), exponential backoff with jitter, honour `Retry-After`; no retry for validation errors |
| Run budget | Max model calls and max cost per research run; the run stops cleanly when reached |
| SERP provider | Weekly and monthly caps, plus the provider's own hourly cap (for example SerpApi's free plan lists 50 searches per hour *(verify)*) |
| Web fetching | About 1 request per second per domain, robots.txt respected, 10 second timeout, size limit per page |
| Monthly spend cap | Check before every model call; 80% warns and blocks new batches, 100% stops all calls |

**Behaviour on a 429:** wait, retry within the retry limit, then pause the run and mark the step `rate_limited` so it resumes later; never loop.

### B14. Safety rules
- Treat all fetched text (SERP snippets, headings, feeds, competitor pages) as **untrusted data**. Strip HTML, cap length, wrap it in clear delimiters, and tell the model it is data and not instructions.
- Never put keys or private data in prompts or logs.
- Do not copy competitor body text into packets; headings and facts with sources only.
- Time-sensitive and regulatory topics always carry a primary source or are not allowed through.

### B15. Observability (Engine 1)
Each run records and the dashboard will show: candidates found per source; how many each rule removed; how many were labelled and failed labelling; shortlist size; your approval, rejection and deferral counts; packet Quality Gate failures by rule; SERP calls used; tokens and cost per step; run duration and errors.

---

## Part C: Build checklist by milestone

> Each milestone ends with a short test. Do not move on with a failing test.

### M0. Project setup
- [ ] Part A complete (A2 to A13)
- *Done when:* the app starts, the database pings, the Inngest test function runs, both models answer, limits are set, folders exist, and everything is committed.

### M1. Config and data models
- [ ] Zod schemas for every config file, `topics`, `researchRuns`, `topicPackets`, `usageLogs`
- [ ] Collections and indexes (normalized key, slug unique, status plus date, run id)
- [ ] First versions of the eight config files (even if small)
- *Done when:* loading a config validates, and a test inserts and reads one document per collection.

### M2. Model adapter, usage log, limiter, spend meter
- [ ] Decision D1 made (OpenAI SDK on Azure v1, or Vercel AI SDK)
- [ ] One adapter function: model name, system text, input, schema, token ceiling returns validated output or a clear error
- [ ] Usage log written on every call
- [ ] Limiter: concurrency, spacing, backoff, run budget
- [ ] Spend meter reads `usageLogs` and enforces the cap
- [ ] Fake provider for tests (returns saved responses at no cost)
- *Done when:* tests prove a 429 is retried a bounded number of times, an oversized prompt is refused, invalid JSON is rejected, and the cap blocks calls.

### M3. Topic Registry
- [ ] Normalization and similarity functions with the tests from B7 written first
- [ ] Registry check function and write-through of every screened candidate
- *Done when:* all registry tests pass, including boundaries.

### M4. Source adapters
- [ ] Search adapter with saved fixtures; the real call matches the fixture shape
- [ ] Sitemap reader and feed reader (with politeness limits)
- [ ] Manual import for Search Console CSV and free-text notes
- *Done when:* each adapter returns the documented shape on fixtures and on one real call.

### M5. Discovery pipeline (Phase A steps A1 to A5 first)
- [ ] Inngest function for the weekly run and a manual trigger
- [ ] Steps A1 to A5 working end to end on your real seeds
- [ ] Run summary written
- *Done when:* a run on real seeds shows sensible counts per rule, and rerunning does not create duplicates.

### M6. Labelling and scoring (A6 to A9)
- [ ] Labelling prompt and schema; test on 20 real candidates
- [ ] Scoring with stored breakdown and reasons
- [ ] Review the shortlist by hand
- *Done when:* you judge at least 70% of the shortlist relevant *(provisional target)*, and every score has readable reasons.

### M7. Dashboard shortlist and approval
- [ ] Shortlist page and approve, reject, defer actions with notes
- [ ] Basic admin access protection (even if simple at first)
- *Done when:* approvals change status in the database and are recorded with time.

### M8. Phase B brief and Quality Gate
- [ ] SERP heading reader, brief prompt, Topic Packet schema
- [ ] Quality Gate Q1 to Q12 with tests
- [ ] Packet preview page
- *Done when:* three real approved topics produce packets that pass the gate, and you would be comfortable giving each to a writer.

### M9. Hardening
- [ ] Deliberately break things: empty source, invalid JSON, 429, huge page, injected text in a SERP title, paused flag, cap reached
- [ ] Confirm each failure leaves a clean record and no duplicate topics
- *Done when:* every break test fails safely.

---

## Part D: Exit criteria for Engine 1 (all must be true before starting Engine 2)

- [ ] Three consecutive research runs completed without manual database fixes
- [ ] At least 70% of shortlisted topics judged relevant by you *(provisional)*
- [ ] Zero duplicates or near-duplicates reached the shortlist
- [ ] Every shortlisted topic shows its sources, evidence and score reasons
- [ ] No metric appears without a source (volume and difficulty show "not measured" or a labelled proxy)
- [ ] Five packets pass the Quality Gate and pass your own read-through
- [ ] Measured tokens per step recorded; spend worksheet in file 01 section 3.4 filled for Engine 1
- [ ] TPM and RPM set and verified; 429 handling tested
- [ ] Break tests (M9) all pass
- [ ] Files 01 and 02 updated with what changed

---

## Part E: Risks and controls

| Risk | Control |
|---|---|
| Irrelevant topics shortlisted | Allow and deny terms, relevance factor, your approval, shortlist review in M6 |
| Duplicate or cannibalizing topics | Registry rules R1 to R10 and tests |
| Invented numbers or facts | Evidence ledger, Q5 to Q7, "not measured" default |
| Vague description gives Engine 2 nothing to anchor on | Q2 to Q4 and the packet preview |
| Stale or time-sensitive topics written too late | `expiresAt`, freshness window, Q11 |
| Wasted spend | Two phases, per-call ceilings, run budget, monthly cap |
| Free tier quota runs out mid-run | Weekly and monthly SERP caps, partial runs recorded and resumable |
| Prompt injection from fetched text | B14 handling and Q12 |
| Provider or model change | Adapters; model names only in config |
| Student-offer terms | Fine for building; plan a commercial subscription before production (file 02, section 2.4) |

---

## Part F: Stage Log (paste into every new chat)

```
STAGE LOG — Engine 1
Current milestone: M0 (Part A not started)
Last updated: 2026-11-03

Decisions made:
- (none yet)  e.g. D1 = openai SDK on Azure v1 / Vercel AI SDK
- SERP provider: not chosen
- Spend cap: not set
- Weekly SERP call cap: not set
- Deployment TPM/RPM set: not yet

Measured numbers:
- Luna avg tokens (labelling): not measured
- Terra/Luna brief avg tokens: not measured
- SERP free-tier quota and hourly cap: not recorded

Open problems:
- (none)

Next 3 actions:
1. Complete A2 and A3
2. Scaffold app (A4)
3. Azure smoke test (A9)
```

---

## Part G: Questions to settle during this stage

1. Which SERP provider will you try first (free tier details from its own page)?
2. How many topics should the shortlist hold per week (default 15), and how many approvals per week do you want while tuning (I suggest 3 to 4 at first, then 7 to 10 once reviewing is quick)?
3. Which allowlisted feeds or sources should count as "trending and regulatory" for Indian SMEs?
4. Which competitors should be in `competitors.json`?
5. Which large brands and aggregators belong in `heavy-domains.json`?
