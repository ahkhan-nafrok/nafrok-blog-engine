# NAFROK Blog Agentic Engine: Resources and Infrastructure

**Status:** Draft v0.1, 2026-11-01
**Purpose:** a knowledge baseline of *what we use, where it runs, what it costs, and what limits apply*. It contains **no code and no setup steps**. Building starts only after the engine design (`01-nafrok-blog-engine-design.md`) and this document are agreed.

**Legend:** **[DECIDED]** agreed · **[RECOMMENDED]** Claude's suggestion, not yet confirmed · **[PENDING]** needs a decision or measurement · **verify** means a third-party figure to confirm on the vendor's own page before relying on it.

---

## 1. Resource map

| Layer | Tool | Role | Plan / cost | Status |
|---|---|---|---|---|
| AI models | Azure AI Foundry: gpt-6.1-terra, gpt-6-luna | Writing, labelling, SEO fields | Azure for Students credit; pay per token | **[DECIDED]**, deployed |
| Database | MongoDB Atlas | System of record | Free shared tier to start (verify limits) | **[DECIDED]** |
| Workflow and scheduling | Inngest Cloud + TypeScript SDK | Weekly jobs, events, retries, sequential processing | Free plan to start (verify limits) | **[DECIDED]** |
| Admin dashboard and API | Next.js (App Router) + TypeScript + Tailwind v4 | Review queue, audit, monitoring, API | Hosting plan **[PENDING]** | **[DECIDED]** |
| Public blog | Existing nafrok.com Next.js site | Shows published articles only | Existing hosting | **[RECOMMENDED]** |
| Validation | Zod | Schemas for all packets, outputs and config | Free, open source | **[DECIDED]** |
| Search data | SERP API (provider pending) | Related searches, People-also-ask, top-10 results | Free tier | **[PENDING]** |
| Webmaster data | Google Search Console, Bing Webmaster Tools | Own-site queries, manual keyword research | Free | Verified |
| Keyword Planner | Google Ads account (no campaign) | Volume ranges, manual | Free | Setup in progress |

---

## 2. Azure

### 2.1 Account facts
- Subscription type: **Azure for Students**, with a resource group already created in the portal. At the time of the screenshot, current cost was $0.00 and no resources had emitted usage.
- The student offer comes with about $100 of credit for 12 months *(verify in the portal)*. When the credit is used up or the 12 months pass, the subscription is **disabled rather than billed**; charges only start if you upgrade to pay-as-you-go.

### 2.2 Models deployed (**[DECIDED]**)
| Deployment | Deployment type | Used for |
|---|---|---|
| gpt-6.1-terra | Global Standard | Writing; optional advisory audit checks |
| gpt-6-luna | Global Standard | Labelling; SEO fields |

Model details, prices and limits are in file 01, section 2.

### 2.3 Things to leave alone
- **Playground "Web search" tool:** uses Bing grounding with extra costs, and data leaves the Azure compliance boundary.
- **"Save as agent":** not needed; our workflow is our own code.

### 2.4 Pending
- **[PENDING]** Read each deployment's TPM/RPM (Details tab) and set low limits.
- **[PENDING]** One real API call from code to each deployment, using the Azure OpenAI v1 endpoint and key.
- **[PENDING]** Create a budget alert in Cost Management.
- **[PENDING] Commercial use:** the student offer targets learning and non-commercial work. Fine for design, build and test; plan a commercial subscription or credits before production. The Azure for Startups credits are offered to new Azure customers only, so eligibility is uncertain.

### 2.5 Endpoints
Foundry shows a project endpoint and an Azure OpenAI v1 endpoint. Both go in environment variables only, never in code, docs or the browser.

---

## 3. MongoDB Atlas

### 3.1 Role
System of record for topics, articles, revisions, audits, jobs and usage.

### 3.2 Plan and region
- **[RECOMMENDED]** Free shared tier to begin *(verify current storage and feature limits)*. Article text is small, so storage is unlikely to be the first limit.
- **[RECOMMENDED]** Choose a Mumbai or nearby India region if offered, for latency with the Bangalore team and Indian hosting regions.
- Free tiers may not include automated backups *(verify)*; plan **regular manual exports** until a paid tier.

### 3.3 Logical collections
| Collection | Holds |
|---|---|
| `researchRuns` | Each weekly or manual research run, counts, errors, rule versions |
| `topics` (the **Topic Registry**) | Normalized key, slug, cluster, intent, status, verdict history, rank score and reasons |
| `topicPackets` | Phase B briefs (the handoff to Engines 2 and 3) |
| `articles` | Current article, status, SEO Record link, approval and schedule |
| `articleRevisions` | Immutable snapshots of every generated or human edit |
| `seoRecords` | Engine 3 output, stored separately from the body |
| `auditRuns` | Each audit attempt, findings, overrides |
| `workflowJobs` | Stage state, attempts, idempotency keys, non-secret errors |
| `usageLogs` | Per-call tokens and estimated cost by stage, model and blog |
| `config` | Seeds, exclusions, taxonomy, thresholds, prompt and rule versions, spend cap |

Every record carries `siteId` (**[OPT]**, for later reuse).

### 3.4 Rules
- Official Node.js driver only (do not mix it with Mongoose).
- Indexes for: status plus date, normalized key, slug (unique), scheduled time, idempotency keys.
- Conditional state updates (change status only if it is still the expected one) instead of relying on transactions.
- Cache the client across serverless invocations.
- Dedicated database users with minimal permissions; the **public blog gets read-only access to published content only** (or reads through the engine's API).
- Credentials only in environment variables.
- **[PENDING]** Network access: serverless hosts use changing IP addresses, so decide the allowlist approach and keep strong credentials.

---

## 4. Inngest (workflow and scheduling)

### 4.1 Why Inngest **[DECIDED]**
It gives scheduled functions, event-driven workflows, durable step execution, automatic retries and concurrency control, without running a worker server of our own. For a first agent engine this removes the most failure-prone infrastructure.

### 4.2 Alternatives considered
- **BullMQ + Redis:** familiar queue model, but needs an always-on worker host and Redis, which means cost and operations work now.
- **Trigger.dev or similar:** comparable idea; no advantage that justifies switching.

Keep the workflow layer behind a small interface so migration stays possible.

### 4.3 Planned functions (design only)
| Function | Trigger |
|---|---|
| Weekly research (Phase A) | Schedule, plus manual run |
| Topic brief (Phase B) | Event: topic approved |
| Article pipeline: write, SEO, audit | Event: brief ready, concurrency limit of 1 |
| Publish sweeper | Schedule, every few minutes |
| Spend guard and usage rollup | Called before each model call; periodic rollup |

### 4.4 Design rules
- **State lives in MongoDB; Inngest executes.** Do not duplicate Inngest's own run history.
- **Do not hold a workflow open waiting for a human.** The research function ends after saving the shortlist; clicking "approve" emits an event that starts the next function.
- **Sequential by configuration:** set concurrency to 1 explicitly and also claim the next queued article with an atomic database update. Do not assume a default.
- **Each step must fit the host's function time limit** *(verify limits on the chosen plan)*; keep steps small and save outputs between steps.
- **Idempotency:** unique job and stage keys, so a repeated event cannot create a duplicate article or publication.
- **Bounded retries:** only for temporary errors; permanent validation errors are not retried.
- Free plan has monthly execution and concurrency limits *(verify)*; at 7 to 10 articles a week, usage should be modest, but track it.

---

## 5. Frontend

### 5.1 Two separate surfaces
| Surface | Where | Who sees it |
|---|---|---|
| **Public blog** | Routes inside the existing nafrok.com Next.js site (`/blog`, `/blog/[slug]`, sitemap) **[RECOMMENDED]** | Everyone |
| **Admin dashboard** | Separate Next.js project in the engine repo, on a private subdomain, `noindex`, login required | You only |

### 5.2 Blog location **[PENDING]**
- **Recommended: `nafrok.com/blog`.** Search authority builds on one domain, and the change on the main site is additive (new routes only). No login system is added to the main site.
- Alternative: a subdomain such as `blog.nafrok.com`. Workable, but search engines may treat it as a more separate site; a brand-new domain is the weakest option.

### 5.3 How the public blog gets content
The blog fetches **only published** articles from a read-only endpoint (or a read-only database user) and uses static generation with on-demand revalidation, so a post appears right after publishing and loads fast. Drafts and scheduled items are never exposed; the filter happens on the server, not in the frontend.

### 5.4 Stack for both surfaces
- Next.js App Router and TypeScript, Tailwind CSS v4 (matches the existing NAFROK 2.0 stack).
- Public blog: server-rendered markdown with minimal client JavaScript.
- Dashboard: tables for queue and audits, a markdown editor with preview, a revision diff view. Start with plain components; add a UI library only if it saves clear time.

---

## 6. Backend and pipeline

### 6.1 Choice **[RECOMMENDED]**
**Node.js (current LTS) with TypeScript, inside the Next.js project:** API routes for the dashboard, and Inngest functions for the pipeline, all in one codebase.

Why not a separate backend (Express or Python/FastAPI) for V1:
- One deploy, one language, and **shared Zod types** between UI, API, pipeline and database.
- You already work in Next.js and MongoDB.
- Everything the engines need is network calls (model, search, database), which Node handles well.
- Python can be added later as a separate worker only if a task needs it (heavy text processing, for example).

### 6.2 Layers inside the project (design)
| Layer | Responsibility |
|---|---|
| `ai` | Provider adapter: one function that takes model name, schema, system text, input and token limit, and returns validated output; handles timeouts and usage logging |
| `engines` | One module per engine: its prompt, rules, input and output schemas, tests |
| `tools` | Topic Registry, spend meter, rate limiter, SERP adapter, sitemap reader, link checker, JSON-LD validator |
| `workflow` | Allowed status transitions and Inngest functions |
| `db` | Collections and conditional updates |
| `publishing` | Read-only published endpoint and revalidation call |

### 6.3 AI access
- Calls go through the provider adapter only; engines never import a vendor SDK.
- **[PENDING]** Choose the SDK at build time: the Vercel AI SDK's Azure provider, or the standard OpenAI SDK pointed at the Azure v1 endpoint. Either works behind the adapter.
- Structured outputs validated with Zod; invalid output is not stored as trusted state.
- Model names and token ceilings come from config.

### 6.4 Supporting tools
- **SERP adapter:** one interface, provider chosen later (free tiers: about 250 a month on SerpApi, 5,000 a month on Bright Data per their pages; verify).
- **Sitemap and page reading:** HTML and XML parsing; respect robots.txt; limit request rate; treat all fetched text as untrusted data.
- **Markdown rendering and sanitizing** for the public blog.
- **JSON-LD check:** parse and required-field validation.
- **Link checker** for configured domains only.
- **Logging:** structured logs with no secrets; error tracking tool optional later.

---

## 7. Authentication

- Single administrator for V1; **server-enforced** access for every dashboard page and admin API. A hidden URL or client-only check is never enough.
- **[PENDING]** Pick a maintained library (Auth.js or Better Auth) when building; restrict to one named admin identity; secure session cookies.
- Internal workflow endpoint is protected by the workflow platform's signing key.

---

## 8. Environments and secrets

- **Repository:** a separate repo for the engine; the public site only gains blog routes.
- **Environments:** local development (Next.js plus the Inngest dev server and Atlas), then production. Add a preview environment later if needed.
- **Environment variable names only (values never stored in docs):**

```
AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY
MODEL_WRITER, MODEL_LIGHT
MONGODB_URI, MONGODB_DB
INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY
SERP_PROVIDER, SERP_API_KEY
AUTH_SECRET, ADMIN_EMAIL
SITE_BASE_URL, REVALIDATE_SECRET, PUBLIC_READ_TOKEN
MONTHLY_SPEND_CAP_USD, WEEKLY_SERP_CALL_CAP
```

---

## 9. Hosting

| Piece | Option | Note |
|---|---|---|
| Admin dashboard and API | Vercel project (separate from the main site) | The free Hobby plan is for **personal, non-commercial use**, so a commercial deployment needs an eligible plan **[PENDING]** |
| Cron on Vercel | Not used; Inngest schedules instead | Vercel cron on Hobby is limited in frequency and timing precision |
| Public blog | Existing nafrok.com hosting | No new hosting |
| Workflow | Inngest Cloud calls the deployed app's handler | No always-on worker |
| Optional later | A separate always-on worker host | Only if a task outgrows serverless; check current free-service limits first |

---

## 10. Limits and costs to verify

| Item | What to verify |
|---|---|
| Azure credit and subscription terms | Credit balance, expiry, commercial-use terms |
| Terra and Luna prices | Azure pricing page vs third-party figures |
| Deployment TPM/RPM | Details tab on each deployment |
| Prompt caching | Applies to these deployments? |
| MongoDB free tier | Storage, backups, connection limits |
| Inngest free plan | Monthly executions, concurrency |
| Vercel plan for commercial use | Eligible plan, function time limit |
| SERP API free tier | Monthly quota; whether it renews |

---

## 11. Security basics

- All dashboard pages and admin APIs need server-side auth.
- The public site can read **published** content only; drafts and audit findings stay private.
- Secrets only in environment variables or a secret manager; never in browser code or docs.
- Validate every model response before storing or advancing state; allow only listed status transitions.
- Treat search results and fetched pages as untrusted input.
- Log approvals, rejections, edits, overrides, schedule changes and publish attempts.
- A pause switch for new jobs and a separate cancel for pending publication.
- Back up content and test a restore before launch.

---

## 12. Pending decisions

- [ ] Blog location (`nafrok.com/blog` recommended)
- [ ] Hosting plan for the dashboard (commercial eligibility)
- [ ] SERP API provider
- [ ] Azure TPM/RPM, test calls, budget alert
- [ ] Commercial Azure subscription before production
- [ ] AI SDK choice (Vercel AI SDK vs OpenAI SDK on the Azure v1 endpoint)
- [ ] Auth library
- [ ] Atlas network access approach and backup routine
- [ ] Monthly spend cap number
