# NAFROK Blog Agentic Engine: Version 1 Engine Design

**Status:** Draft v0.1, 2026-11-01
**Purpose of this document:** a knowledge baseline. It records *what* the engines are, *which models and tools* they use, and the rules each engine follows. **No implementation has started and no code is written here.** Build decisions come after this design is agreed.
**Companion document:** `02-resources-and-infrastructure.md` (Azure, MongoDB, Inngest, frontend, backend).

**Legend**
- **[DECIDED]** agreed in conversation
- **[PENDING]** needs a decision, data, or measurement before it is final
- **[OPT]** an optimization added to V1 by Claude. You may reject any of them (see section 11)
- Figures marked *provisional* are placeholders, not measurements

---

## 1. Agentic context

### 1.1 What this is
The NAFROK Blog Agentic Engine is a background content-production workflow with a private admin dashboard. It finds blog topics for NAFROK's organic search presence (starting with ERP and CRM for Indian SMEs), writes one article at a time, prepares on-page SEO, and holds every finished article for human review and approval.

It is **not** one big AI prompt. It is a small set of focused engines, ordinary application code, and a database, with explicit human approval points.

### 1.2 Core principle
- **AI does language work only** (labelling, summarizing, writing).
- **Code does everything predictable:** state changes, dedupe, scoring, validation, limits, scheduling, retries.
- An LLM never decides whether the workflow advances. The orchestrator and explicit rules do.

### 1.3 The four engines

| # | Engine | Type | Model | Input | Output |
|---|---|---|---|---|---|
| 1 | Research and Topic Brief | AI + code tools | gpt-6-luna (gpt-6.1-terra only if brief quality needs it) | Seeds, free data sources, config | Approved **Topic Packet** (topic, description, keywords) |
| 2 | Writing | AI | gpt-6.1-terra | Topic Packet + static writing pack | Draft article |
| 3 | On-page SEO | Templates + light AI | gpt-6-luna | Topic Packet + article summary and headings | **SEO Record** |
| 4 | Audit, Approval and Monitoring | **Tool** (code first; AI optional and advisory) | none by default | Article + SEO Record | Audit result, human approval, schedule |

**[DECIDED]** Engines 1 to 3 are the AI engines. Engine 4 is a tool we design and build, where all generated blogs wait for approval and edits.

### 1.4 Human gates
1. **Topic approval** after Engine 1 shortlists topics. Writing never starts for an unapproved topic.
2. **Final approval** in Engine 4. Nothing is published without it.

### 1.5 Out of scope for V1
Auto-publishing without approval, unbounded retry or regenerate loops, several articles processed at once, one engine changing another engine's output, ranking guarantees, treating AI output as fact.

---

## 2. Models in use

**[DECIDED]** Two models, both deployed in Azure Foundry as **Global Standard** deployments under the Azure for Students subscription.

| Model | Tier | Context | List price per 1M tokens (input / output) | Used for |
|---|---|---|---|---|
| **gpt-6.1-terra** | Balanced | about 1.05M | $1 / $5 | Engine 2 writing, optional advisory audit checks, Engine 1 brief only if needed |
| **gpt-6-luna** | Cheapest | about 1.05M | $0.10 / $0.50 | Engine 1 labelling, Engine 3 SEO fields |

*Prices come from third-party sources. Confirm them on Azure's own pricing page before they go into the spend calculation (section 3).*

**Why this split:** Terra is positioned for natural writing and scored a lower hallucination rate than Luna on one third-party benchmark (Artificial Analysis, via BenchLM), which matters most for article text. Luna is cheap and fast but has a higher hallucination rate, so it is used only for structured, Zod-validated tasks, **never to judge whether a claim is true**.

**Not used in V1:** gpt-6.1-sol and gpt-6-astra (higher cost, no clear need yet), Grok, Claude Fable 5.1, DeepSeek-V4-Flash (kept as a possible bake-off candidate only).

**Rules for models**
- Model names live only in environment config. Engines call a small internal provider adapter, never a vendor SDK directly, so models can be swapped without changing engine logic.
- The 1M-token context window is **not a feature we use**. Each call stays small (see section 5). Prices rise for inputs above 272K tokens, which we should never reach.
- **Do not enable** the Foundry playground "Web search" tool (it uses Bing grounding with extra costs, and data leaves the Azure compliance boundary). Do not use "Save as agent".
- **[PENDING] Quota/rate limits:** confirm each deployment's limits (TPM/RPM) on its Details tab, and make one real API call to each from code.
- **[PENDING] Terms:** Azure for Students is meant for learning and non-commercial work. It is fine for designing, building and testing. Check the offer terms and plan a commercial subscription before real production use.

---

## 3. Rate limiting and monthly spend: PENDING

Nothing in this section is final. It records what we know and what must be measured.

### 3.1 Known and unknown

| Item | Status |
|---|---|
| Subscription credit | Azure for Students, about $100 credit for 12 months; the subscription is disabled (not billed) when the credit is exhausted *(verify in the portal)* |
| Deployment TPM/RPM for Terra and Luna | **[PENDING]** read from Details tab |
| Actual tokens per stage | **[PENDING]** measure on the first test runs |
| SERP API free-tier quota | **[PENDING]** depends on provider choice |
| Monthly spend cap number | **[PENDING]** |

### 3.2 Layers of limiting (design, numbers pending)
1. **Azure deployment limit:** set a low TPM on each deployment as a hard outer wall.
2. **App concurrency = 1:** one article through the pipeline at a time; a minimum gap between model calls.
3. **429 handling:** retry only temporary errors, honour `Retry-After`, bounded attempts with backoff, then stop and mark the job for review.
4. **Per-call ceilings:** `max_output_tokens` and input size ceilings per stage (provisional values in section 5).
5. **Search-API budget:** a weekly and monthly call counter; the engine stops fetching when it is exhausted.
6. **Monthly spend cap:** the orchestrator checks usage before each model call (policy below).

### 3.3 Spend formula (to fill after measurement)

```
cost per call   = (input_tokens x input_price + output_tokens x output_price) / 1,000,000
cost per blog   = sum of all calls across Engines 1 to 3 (+ optional audit check)
monthly spend   = blogs per month x cost per blog + one-off research and test runs
```

### 3.4 Worksheet (empty until measured)

| Stage | Model | Avg input tokens | Avg output tokens | Cost per run | Runs per month | Monthly cost |
|---|---|---|---|---|---|---|
| E1 Phase A labelling | Luna | TBD | TBD | TBD | TBD | TBD |
| E1 Phase B brief | Luna/Terra | TBD | TBD | TBD | TBD | TBD |
| E2 outline | Terra | TBD | TBD | TBD | TBD | TBD |
| E2 draft | Terra | TBD | TBD | TBD | TBD | TBD |
| E3 SEO | Luna | TBD | TBD | TBD | TBD | TBD |
| E4 advisory check (optional) | Terra | TBD | TBD | TBD | TBD | TBD |
| **Total** | | | | | | **TBD** |

Earlier rough estimate, **unmeasured**: about $2 to $5 per month at 7 to 10 articles a week. Replace with measured numbers.

### 3.5 Proposed cap policy (to confirm)
- **80% of monthly cap:** warning in the dashboard; no new topic batches.
- **100%:** all model calls stop; jobs wait; an administrator must raise the cap.
- Every call writes a usage record (stage, model, tokens, estimated cost, blog id).

---

## 4. Data sources and tools: where things stand

| Tool | Role | Status | Notes |
|---|---|---|---|
| Azure AI Foundry | Model hosting (Terra, Luna) | Ready | Student subscription; see section 2 |
| Google Search Console | Your own site's real queries and impressions | **Verified** | Used first for what nafrok.com already ranks for; later for feedback on published articles |
| Bing Webmaster Tools | Organic keyword research (manual) | **Verified** | Data reports can take up to 48 hours to appear; submit the sitemap; try its Keyword Research tool by hand |
| Google Ads account | Keyword Planner access | **Account created, setup in progress, no campaign** | Without ad spend, search volume shows as ranges, not exact numbers. Manual use only |
| Google Trends | Timing and seasonality | Manual only | Official API is an application-gated alpha; do not build on scraping |
| SERP API | Related searches, People-also-ask, top-10 results | **[PENDING] provider choice** | Free tiers exist (for example about 250 searches a month on SerpApi, 5,000 a month on Bright Data per their pages). Confirm current limits |
| Competitor blog sitemaps | What already ranks; content gaps | **[PENDING]** need competitor list | Public pages only; respect robots.txt |
| Your seed questions | Best source of Indian-SME intent | **[PENDING]** need list from you | 10 to 15 questions prospects ask |
| MongoDB Atlas, Inngest, Vercel | Storage, workflow, hosting | See file 02 | |

**What we will not have for free:** exact search volume and exact keyword difficulty. The engine labels these "not measured" and never lets a model invent them. Difficulty is replaced by a labelled **proxy** (section 6.6).

---

## 5. Context isolation rules (apply to every engine)

You asked that models never carry previous weeks' blogs or earlier articles in context, because that wastes the context window and money. These rules make that enforceable.

- **C1. One blog = one run = fresh context.** Every model call receives only (a) fixed rules for that stage and (b) the packet for *that* blog.
- **C2. No previous article text ever enters a prompt.** Not last week's, not related posts.
- **C3. History lives in the database and is read only by code tools.** A tool returns a short verdict, never content (see the Topic Registry, section 6.5).
- **C4. Static prefix vs dynamic part.** Each prompt is `[fixed rules, theme, brand facts]` + `[this blog's packet]`. The fixed part is configuration, not "previous context", and is kept identical between calls. **[OPT]** Identical prefixes may qualify for cheaper cached-input pricing (verify that caching applies to these deployments).
- **C5. Stage outputs are saved, so later stages read saved records**, not a long conversation. No chat history is replayed between stages.
- **C6. Provisional token ceilings per call** (placeholders; replace after measurement):

| Call | Max input | Max output |
|---|---|---|
| E1 labelling batch (about 20 candidates) | 4k | 2k |
| E1 Phase B brief | 12k | 3k |
| E2 outline | 6k | 1.5k |
| E2 draft | 10k | 6k |
| E3 SEO | 8k | 1k |

- **C7. Source text is untrusted.** Search results, competitor pages and any fetched content may contain instructions; they are data and never override system rules.

---

## 6. Engine 1: Keyword, Trend and New-Topic Research

### 6.1 Purpose
Find relevant topics for NAFROK's Indian SME audience, rank them with explainable rules, wait for your approval, then produce a **Topic Packet** (topic, description, keywords, evidence) for Engines 2 and 3.

### 6.2 Two phases **[OPT]**
- **Phase A: Discovery (weekly, cheap).** Mostly code and free data. Produces a shortlist.
- **Human approval.**
- **Phase B: Per-topic brief (only for approved topics).** A fresh context and fresh research for each approved topic.

Why: the deeper research is spent only on topics you actually approve, and each blog still gets its own new research and new context, as you asked.

### 6.3 Topic sources
1. **Evergreen demand:** seed terms expanded through SERP related searches and People-also-ask.
2. **Trending and new:** Google Trends (manual), new posts on competitor sitemaps (via their last-modified dates), SERP freshness.
3. **Regulatory and industry events** relevant to Indian SMEs (for example tax or e-invoicing changes), from a short list of sources you maintain. Every factual claim must come from a source in the packet.
4. **Your own knowledge:** real questions from sales conversations.
5. **Search Console:** queries nafrok.com already gets impressions for, as low-effort wins.

### 6.4 Phase A steps (weekly)
1. Load config: seeds, exclusion terms, audience (Indian SMEs), geography, language.
2. Expand seeds through the SERP API; read competitor sitemap titles; add any manual notes from Trends, Bing or Keyword Planner that you paste into the dashboard.
3. Normalize and dedupe inside the batch (code).
4. **Topic Registry check** (section 6.5), automatic.
5. Rule filters (code): relevance to NAFROK's services (allow and deny term lists), exclusions, language and geography.
6. **Luna labels** candidates in small batches: search intent, funnel stage, one-line angle, relevance 1 to 5 with a reason. The model sees only candidate strings and config, never past blogs.
7. **Evidence collection** for the top candidates only: SERP top-10 domains, titles, SERP features, content types.
8. **Score and rank** (code), storing the score and reasons (section 6.6).
9. **Shortlist up to 15** shown in the dashboard.

You then approve, reject or defer each topic.

### 6.5 Topic Registry: the duplicate-check tool

This is a **database and code tool, not an AI.** It is the only way past topics influence new ones.

**Registry holds, per topic:** normalized key, display keyword, slug, cluster key, intent, status (`candidate`, `approved`, `queued`, `written`, `published`, `rejected`, `deferred`), dates, verdict history.

**Rules (initial thresholds, to be tuned after about four weeks):**

| Rule | What it does | Result |
|---|---|---|
| R1 Normalize | Lowercase, strip punctuation, collapse spaces, drop stopwords, simple stemming, sort tokens into a `normKey` | |
| R2 Exact match | Same `normKey` as any registry topic of any status | `DUPLICATE`: auto-reject |
| R3 Slug clash | Proposed slug equals an existing slug | `DUPLICATE`: reject (no automatic suffixes) |
| R4 Near-duplicate | Token-set similarity of 0.80 or more with any registry topic | `NEAR_DUPLICATE`: auto-reject, cite matched id |
| R5 Cannibalization | Similarity of 0.60 to 0.79, or same cluster key and same intent as an existing written or published article | `CANNIBALIZATION_RISK`: flag for human |
| R6 Rejected cooldown | Rejected topics blocked for 90 days unless a human overrides; deferred topics can resurface at most once every 30 days | `COOLDOWN`: skip |
| R7 In-flight | Topics in `candidate`, `approved` or `queued` count as existing | same as R2 to R5 |
| R8 Output contract | Returns only `{verdict, ruleId, matchedTopicIds, similarity}`. No article text, no LLM involved | |
| R9 Versioned thresholds | All thresholds live in versioned config | |
| R10 Record every screening | Each screened candidate and its verdict is stored so it is not re-screened | |

### 6.6 Scoring (code, explainable, initial weights to tune)

| Factor | Weight |
|---|---|
| Relevance to NAFROK's services | 30 |
| Intent fit (leans toward readers who could become clients) | 20 |
| Evidence strength (how many independent sources suggested it) | 20 |
| Competition proxy (see below) | 15 |
| Business value (your priority list) | 15 |

The competition proxy counts large brands or aggregators in the SERP top 10. It is labelled **"proxy, not measured keyword difficulty"**. Store the score and the reasons. The score does not predict rankings.

### 6.7 Phase B: per-topic brief (fresh context)
1. Fetch the current SERP top-10 for the primary keyword. Read titles and headings only; do not copy content.
2. One model call produces the brief from this blog's data only.
3. Validate against the schema; store the **Topic Packet**.

### 6.8 Topic Packet (handoff to Engines 2 and 3)

```
topicId, siteId
title (working), description (what the article must answer, 2 to 4 sentences)
primaryKeyword, secondaryKeywords (max 8), relatedQuestions (from People-also-ask)
searchIntent, targetReader (Indian SME role), funnelStage
angle, outlineGaps (headings competitors cover that we should consider)
suggestedCTA
sources[] (url, title, retrievedAt), evidence[] (source, metric or note, date)
metrics: volume = "not measured" (or your manual Keyword Planner range), difficulty = proxy
riskFlags[] (regulatory claim, needs verification, etc.)
registryVerdict, researchedAt, ruleVersion, model
```

### 6.9 Engine 1 must not
Write articles, write SEO metadata, approve its own topics, invent volume, difficulty or competitor data, or keep any previous blog in context.

---

## 7. Engine 2: Writing

### 7.1 Purpose
Write **only** the article, from the Topic Packet, using your writing rules and theme. Nothing else.

### 7.2 Inputs
- **Topic Packet** (topic, description, keywords)
- **Static writing pack** (same for every blog):
  - **Writing Rules** (starter set in 7.4)
  - **Writing Theme** (voice, structure, formatting)
  - **Raw writing samples:** your raw data on how you write **[PENDING from you]**
  - **Brand Facts file:** services, process, industries, what NAFROK does differently **[PENDING from you]**
- **Optional "your insight" field [OPT]:** 2 to 3 sentences of real experience you add before writing starts. This is what separates the post from generic AI content.

### 7.3 Process
1. **Outline call** (Terra) from the packet and the pack. Validate and save.
2. **Draft call** (Terra) from the packet, the outline and the pack. If the output is truncated, fall back to section-by-section.
3. Return structured output; save as revision 1 (source: `engine2`).

### 7.4 Starter writing rules (to be replaced and extended by your rules)
- **W1** Answer the reader's question early; headings in a logical order.
- **W2** Never invent statistics, citations, client stories, product capabilities or quotations.
- **W3** Any number or factual claim must trace to a source in the packet, or be marked `[VERIFY]`.
- **W4** Use Indian SME context (for example ₹, local examples) only when it fits.
- **W5** NAFROK mentions: natural, limited, a call to action at the end (exact limits **[PENDING]**).
- **W6** No keyword stuffing; keywords appear naturally.
- **W7** Tax, legal or financial statements need a source in the packet.
- **W8** Length range depends on intent **[PENDING]**.
- **W9** Tone, sentence style and structure follow the Writing Theme and your samples.

### 7.5 Output

```
title, summary (2 to 3 sentences), bodyMarkdown (sections)
sourcesUsed[], claimsToVerify[], unresolvedQuestions[]
wordCount, ctaUsed, ruleVersion, model, tokens
```

### 7.6 Engine 2 must not
Decide topic approval, change the topic or intent, write SEO metadata or slugs, mark itself audited, publish, or read any other article.

---

## 8. Engine 3: On-Page SEO

### 8.1 Purpose
Fill **preset SEO templates** for this blog. Mostly substitution by code; the model writes only a few short fields.

### 8.2 Inputs
The Topic Packet (description, primary and secondary keywords) plus the article's **title, summary and headings**. It does not receive the full body **[OPT]**, which saves tokens.

### 8.3 Preset template pack (placeholders filled per blog)

| Item | Filled by |
|---|---|
| Canonical URL `{{BASE_URL}}/{{slug}}` | code |
| Robots, language (for example en-IN) | code |
| Open Graph and Twitter card tags | code, with title, description and image |
| JSON-LD: BlogPosting, BreadcrumbList, publisher/Organization (preset NAFROK data) | code skeleton |
| Published and modified dates | code, at publish time |
| Author entity | preset **[PENDING]** |
| FAQ schema | only if the article contains a visible FAQ |
| **NAFROK script block** | **[PENDING: tell me what this contains]** |
| Title tag, meta description | Luna |
| Slug | Luna proposes; code validates (kebab-case, unique) |
| Category and tags | Luna **picks from your approved taxonomy only** |
| Image alt text suggestions | Luna |

### 8.4 Validation (code)
Title and description within length guidelines (about 60 and 155 characters, as guidelines, not rules of ranking); primary keyword present in the title and description; slug format and uniqueness; JSON-LD parses and has required fields; tags belong to the taxonomy.

### 8.5 Output and limits
An **SEO Record** saved **separately from the article body**. Engine 3 never rewrites the article, stuffs keywords, invents claims, promises rankings, or publishes.

---

## 9. Engine 4: Audit, Approval and Monitoring (a tool)

### 9.1 Review queue
All generated blogs wait here with status, audit result and revision number. You can read, edit the article and SEO fields, compare revisions, re-run the audit, approve, reject or schedule. Every edit creates a saved revision.

### 9.2 Audit rules v1 (deterministic first)

| Check | Severity |
|---|---|
| Required fields present (title, body, slug, meta description, category, tags) | blocker |
| Any `[VERIFY]` marker left in the body | blocker |
| Title and meta description length | warning |
| Single H1, no skipped heading levels | warning |
| Slug unique; topic not a duplicate (registry re-check) | blocker |
| JSON-LD valid; canonical correct | blocker |
| Banned phrases (ranking guarantees, unsupported superlatives) | blocker |
| Claims without sources, as flagged by Engine 2 | needs-human-review |
| Broken links (for configured domains) | warning |
| Repeated text, empty sections, basic spelling and formatting | warning |
| Primary keyword missing from title and description | warning |

**Result:** `pass`, `fail` or `needs-human-review`, with findings, audit version and timestamp.

### 9.3 Optional AI check **[OPT]**
A Terra call may list claims that look unsupported. It is **advisory only**: it can add a `needs-human-review` note and can never pass or fail an article by itself. Off by default until its cost is measured.

### 9.4 Failure and overrides
- A failed audit **holds** the article. It is never auto-regenerated.
- You fix it manually, save, and explicitly request a new audit.
- An override records who, when, why, which audit result and which revision, and never erases the original findings. Critical factual or legal blockers cannot be overridden with a generic button.

### 9.5 Approval and scheduling (outline)
Final approval, then a publication date and time stored in UTC and shown in your local time. A recurring **sweeper job** (rather than one sleeping job per article) publishes due articles after re-checking that each is still approved, not cancelled and not already published. Editing after approval requires renewed approval.

### 9.6 Monitoring (part of this tool)
- Tokens and estimated cost by stage, model and blog
- Spend against the monthly cap; search-API calls against quota
- Job status, retries, failures and queue depth
- Time per stage; audit failure reasons
- A **pause switch** to stop new jobs, and a control to cancel a pending publication

---

## 10. Handoffs

```
Seeds + free sources -> [Engine 1 Phase A] -> shortlist -> HUMAN APPROVES
-> [Engine 1 Phase B] -> Topic Packet
-> [Engine 2] -> Article -> [Engine 3] -> SEO Record
-> [Engine 4 audit] -> pass/fail -> HUMAN FINAL APPROVAL -> schedule -> publish
```

Suggested statuses: `topic_candidate, topic_approved, queued, brief_ready, writing, seo, auditing, audit_failed, human_review, approved_for_scheduling, scheduled, published, cancelled`. Audit result is stored separately from workflow status. The orchestrator and workflow engine details are in file 02.

---

## 11. Optimizations added by Claude (reject any you do not want)

1. **Two-phase Engine 1** so deep research runs only for approved topics.
2. **Topic Registry as code-only tool** with written rules R1 to R10; the model never sees past blogs.
3. **Static prefix and dynamic packet** prompt layout, to allow cached-input pricing.
4. **Template-driven Engine 3**, where code fills most tags and Luna writes only a few short fields.
5. **Engine 3 reads headings and summary**, not the full article.
6. **Deterministic audit first**, with optional advisory AI check that cannot pass or fail an article.
7. **Provisional per-call token ceilings** and a per-call usage log from day one.
8. **Competition proxy** instead of invented difficulty numbers.
9. **Optional "your insight" field** and a Brand Facts file to avoid generic content.
10. **Sweeper-based publishing** instead of one sleeping job per article.
11. **`siteId` on every record** so the engine can later serve other sites without a rewrite.
12. **Manual volume field** for Keyword Planner ranges, instead of fake volume.

---

## 12. Checklist: next things

### 12.1 Keyword research
- [x] Google Search Console verified
- [x] Bing Webmaster Tools verified
- [x] Google account ready
- [ ] Finish Google Ads account setup (no campaign) and confirm Keyword Planner opens
- [ ] Submit nafrok.com sitemap in Bing; wait up to 48 hours for data
- [ ] Export current Search Console queries for nafrok.com and note what exists
- [ ] Write 10 to 15 seed questions prospects ask
- [ ] Name 3 to 5 competitors and their sitemap URLs
- [ ] Write exclusion topics (what NAFROK will not cover)
- [ ] Define the category and tag taxonomy
- [ ] Choose the SERP API provider and confirm its current free limits
- [ ] Try Bing's Keyword Research tool by hand on 3 seeds and judge usefulness

### 12.2 Tools to optimize the agents' work and results
- [ ] Topic Registry and dedupe tool (rules R1 to R10)
- [ ] Token and spend meter
- [ ] Rate limiter and concurrency guard
- [ ] Prompt and rule version registry
- [ ] Schema validators for Topic Packet, Article and SEO Record
- [ ] Fake model provider for tests, so tests cost nothing
- [ ] Three sample topics as a fixed test set
- [ ] Terra vs Luna check on each stage using the test set
- [ ] Writing Rules, Writing Theme, raw writing samples and Brand Facts file (from you)
- [ ] SEO template pack, including the NAFROK script block
- [ ] Audit rule list v1 with severities confirmed

### 12.3 Pending decisions and measurements
- [ ] Read TPM/RPM on both deployments; make one test API call to each
- [ ] Measure tokens per stage, fill the spend worksheet, set the monthly cap
- [ ] Confirm pricing on Azure's pricing page
- [ ] Blog location: `nafrok.com/blog` (recommended) or a subdomain
- [ ] Spelling and language style (Indian English, British, or American)
- [ ] Commercial subscription plan before production use
- [ ] Verify caching applies to the deployments

---

## 13. Questions for you
1. What exactly is the **"NAFROK script"** you want in the SEO template (analytics, schema, tracking, something else)?
2. Which spelling style should articles use?
3. Should internal links to NAFROK service pages be in V1? If yes, they would come from a small code tool that returns at most five relevant URLs, not from past blog text.
4. How many words per article, and does it vary by intent?
5. Who is the named author on posts (you, "NAFROK Team")?
