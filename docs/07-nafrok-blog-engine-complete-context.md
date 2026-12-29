# NAFROK Blog Engine: complete context (Engines 1 to 4)

Status as of 25 December 2026. First post live: https://nafrok.com/blog/erp-implementation-cost-calculator
Attach this file, `01-nafrok-blog-engine-design.md` and `02-resources-and-infrastructure.md` at the start of any new session. It replaces the older per-engine handoffs for orientation; the per-engine docs in `docs/` still hold the detail.

How to read this file: **[built]** = exists in code and was tested. **[live]** = proven on your real systems. **[open]** = not done. Things I could not verify are marked.

---

## 1. What the system is

An AI-assisted pipeline that finds topics, writes articles, prepares SEO, and publishes to nafrok.com/blog, with you approving at the points that matter. Four engines, one shared database, one admin site.

```
Engine 1 Research  ->  Topic Packet  ->  Engine 2 Writer  ->  Article  ->  Engine 3 SEO  ->  SEO Packet  ->  Engine 4 Publish  ->  nafrok.com/blog
 (weekly, you approve)                    (you press Write)                (automatic)                      (you approve + publish)
```

| | Job | Trigger | Human step | AI? | Status |
|---|---|---|---|---|---|
| 1 | Find topics worth writing | Weekly cron (Mon 06:00 IST) | Approve topics, approve brief | Yes (light model labels, writer model briefs) | Frozen v1, live |
| 2 | Write the article | "Write article" button | Edit in the admin editor if wanted | Yes (outline + chunked draft) | Built, live |
| 3 | SEO packet: title, meta, slug, category, tags, image brief, alt, JSON-LD | Automatic after an article is drafted | Optional override on the /seo screen | Thin (Luna, then Terra if checks fail); the rest is code | Built, live |
| 4 | Review, image, approve, publish, schedule, serve to the site | You, on the /publish screen | Upload image, confirm alt text, approve, publish | None (zero model cost) | Built, live |

**The one rule that governs everything: the engines never override each other.** Engine 2 only trusts what Engine 1's Topic Packet says. Engine 3 never edits article text. Engine 4 never edits article text or SEO fields. Only token, SERP and API usage monitoring and shared infrastructure (model client, database client, auth, admin components) are shared. Lint rules (Boundaries 1 to 6) and tests enforce this; a boundary test fails if an engine imports another.

---

## 2. Stack and infrastructure

- **App:** Next.js 16 App Router, TypeScript (strict, `noUncheckedIndexedAccess`), Tailwind v4, Zod. Repo `nafrok-blog-engine`, `src/` layout, `@/*` alias. Hosted on Vercel Hobby. Separate from the public site repo.
- **Database:** MongoDB Atlas, **one shared database** for dev and production by your choice. Its name is currently `nafrok_engine_test` (see Risks).
- **Jobs:** Inngest Cloud. Every pipeline is an Inngest function; re-sync after adding functions.
- **Models:** Azure AI Foundry, two deployments only: `gpt-6-luna` (light, cheap) and `gpt-6.1-terra` (writer). Via the `openai` SDK on the Azure v1 endpoint.
- **SERP:** Bright Data (free tier). Caps: 240 calls per run, 300 per week, 2,000 per month.
- **Images:** Cloudinary (signed uploads, delivery URLs).
- **Public site:** nafrok.com, a static Next.js site with no database and no login. It reads approved posts from this engine's read-only API.
- **Auth:** one shared admin login for all engines (cookie session, `SameSite=Lax`). Every admin page and server action calls `requireAdmin()`; a test enforces it.

Environment variable names (values live in `.env.local` and Vercel only, never in chat): `MONGODB_DB`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `PUBLIC_READ_TOKEN` (32+ chars), `SITE_REVALIDATE_URL`, `REVALIDATE_SECRET`, `INDEXNOW_KEY` (optional), `SEO_DRAFTER=model`. Everything else: `.env.example` and `npm run env:check`.

Site-side variables (nafrok repo): `BLOG_API_URL`, `PUBLIC_READ_TOKEN`, `REVALIDATE_SECRET`.

---

## 3. Engine 1: research [built, live, frozen]

**Purpose:** decide what to write, from evidence, with no model guesswork about demand.

- **Phase A (weekly):** seeds (`config/engine-1/seeds.json`) are expanded into candidate topics. SERP data comes through one gateway with caching and caps. Competitor sitemaps (`competitors.json`) and allowlisted feeds (`feeds.json`, empty today) add candidates. `exclusions.json` blocks intents that never become clients (jobs, salary, free download...). `heavy-domains.json` is the competition proxy (big brands in the results make a topic harder). A light model labels relevance; code scores. A Topic Registry stops duplicates.
- **Human step 1:** the Topics screen. You approve a shortlist.
- **Phase B:** a brief for each approved topic (writer model), then a quality gate. Passing briefs can be "Approved for writing", which creates the **Topic Packet**.
- **Topic Packet** is the only contract Engine 2 relies on (see `ENGINES-1-2-PIPELINE-CONTRACT.md`).
- Config files: `seeds`, `competitors`, `exclusions`, `feeds`, `heavy-domains`, `limits`, `thresholds`, `services-map`.
- Scripts: `research:run`, `db:init`, plus the dashboard.
- **Open:** seeds, competitors and feeds are still STARTER lists. This is the biggest lever on what gets written. See the SEO plan file, part 4.

## 4. Engine 2: writer [built, live]

**Purpose:** turn one Topic Packet into one article, cheaply and checkably.

- **Trigger:** manual "Write article" per approved topic.
- **Flow:** outline (reasoning effort medium) then drafting in chunks (low), so one failure does not lose the whole article. Terra model. Indian English with British spellings. Length by search intent. A FAQ section when the brief calls for it.
- **Checks C1 to C11** run in code on the result (structure, length, banned phrases, unsourced claims, `[VERIFY` markers, headings, FAQ shape...). Status ends as `drafted` or `held`.
- **Revisions:** every edit makes a new revision in `articleRevisions`. The admin editor edits lines and saves cleanly.
- **Budget:** monthly spend cap (`$5`), per-run cap (12 calls, `$0.40`). Measured first article: about 18.4K tokens, `$0.037`.
- **The writing pack** (`config/engine-2/pack.json`) is sent on every call: voice, sentence style, structure, formatting, `neverSay` list, samples, brand facts, forbidden claims. **It is still `status: "placeholder"`.** This is the file where your real voice goes (see the SEO plan file, part B).
- **Open:** real writing pack; FAQ path tested end to end once more; a crash during an editor save can make later edits return "stale".
- Nuance on independence: Engine 2 reads `topics` as well as the Topic Packet, and writes `queued -> written` back.

## 5. Engine 3: SEO [built, live]

**Purpose:** prepare everything search engines and social platforms need, as a packet, before anything is published.

- **Trigger:** automatic when an article is drafted, plus an hourly sweeper that now pages through all drafted articles (the earlier 200-article limit is fixed), retries temporary errors after 1, 6 and 24 hours, and resumes budget-blocked work in a new month.
- **Code-only analyser:** reads the article and reports on length, keyword use, answer-first intro, heading quality, FAQ, sources, review dates.
- **Thin AI layer:** Luna produces title options, meta options, slug, category, up to 4 tags (from `taxonomy.json`), image brief and suggested alt text. If code checks fail, it escalates once to Terra. Prices measured on 2026-12-14: Luna about `$0.0004` and Terra about `$0.0024` per packet.
- **Checks S1 to S11:** title 30 to 60 chars, meta 120 to 160 chars, slug rules, category/tags from the allowed list, JSON-LD valid, and more.
- **JSON-LD:** BlogPosting and BreadcrumbList. FAQPage is off by default (Google no longer shows FAQ rich results for most sites).
- **Slugs:** reserved in `seoSlugs` so two articles never get the same address.
- **Budget:** its own `$0.50` per month sub-budget, computed from the shared usage log.
- **Admin:** `/seo` list and detail, an override form (you keep full control of keywords, title and meta), and a pause switch.
- **Internal links:** `config/engine-3/links.json` lists pages Engine 3 may suggest. **The statuses are still `placeholder`**; the service pages now exist on nafrok.com, so set them to `live` (see Backlog).
- Scripts: `seo:config`, `seo:db-init`, `seo:analyse`, `seo:prepare`, `seo:compare` (Luna vs Terra on one article, saves nothing), `seo:resume`.
- **Open:** Luna and Terra prices are not marked `verified: true` in `config/engine-3/limits.json` (and the Engine 1 and 2 limits files); the E3-6 live proof of a brand-new article with an FAQ; publisher logo URL in `config/engine-3/publish.json`.

## 6. Engine 4: publish [built, live]

**Purpose:** the last gate. Nothing is public until you approve exactly what the world will see.

- **No AI.** Own collections: `pubStates`, `pubImages`, `pubSnapshots` (insert-only), `pubPosts`, `pubSettings`. Reads Engines 2 and 3 only through a read-only port validated by its own contract. One deliberate cross-engine write: marking the post's `seoSlugs` row as `frozen` at publish (conditional, pinned by a test, never blocks publishing).
- **Gate:** hard checks P1 to P10 (article drafted, SEO packet ready and current, no `[VERIFY`, image valid, alt text confirmed, slug free, head tags and JSON-LD valid, canonical matches the slug, byline ticked). Warnings A1 to A4 (placeholder writing pack, no publisher logo, dead internal link, no author URL) are accepted by ticking a box; a note is optional.
- **Approval is a fingerprint:** a SHA-256 of the exact article, packet, image, alt text and tags. Any later change makes the approval stale and publishing refuses until you approve again.
- **Images:** you upload on the Publish screen (JPEG/PNG/WebP, up to 4 MB, at least 600 x 315). Cloudinary produces the social 1200x630 crop, JSON-LD crops (16:9, 4:3, 1:1), hero and card sizes. You confirm the alt text (125 characters or fewer).
- **Publishing:** Publish now, or Schedule (IST, 2 minutes to 180 days ahead). A 10-minute sweeper runs due posts; crashes retry twice then hold. Unpublish and withdraw-approval exist. Engine 4 starts paused; `pub:resume` turns it on.
- **Tags printed:** title, description, canonical, robots, author, RSS alternate, Open Graph (including image width, height, alt), `article:*`, Twitter card, and optional X handles and Facebook app id. `meta keywords` is deliberately not emitted. JSON-LD gets image (three ratios), `datePublished`, `dateModified`, and author `sameAs` (LinkedIn, GitHub, ahmedhussainkhan.me).
- **Public API** (Bearer `PUBLIC_READ_TOKEN`): `GET /api/public/posts`, `/posts/<slug>` (404 unknown, 410 taken down), `/sitemap`, `/rss`. Responses are built from allow-lists.
- **Notify:** after a change it pings the site's `/api/revalidate` (and IndexNow if a key is set), so pages refresh in seconds.
- Scripts: `pub:config`, `pub:db-init`, `pub:pause`, `pub:resume`, `pub:cloudinary-check`, `pub:preview`. Blueprint: `docs/06-engine-4-publishing-build.md`.

## 7. The public site side [built, live]

nafrok repo (static, no database): `lib/blog/*` (API client, head mapper, Markdown renderer), `app/(website)/blog/page.tsx` and `[slug]/page.tsx`, `blog/rss.xml`, `app/api/revalidate`, plus small additive changes to `sitemap.ts`, `llms.ts`, `llms.txt` and `llms-full.txt`. Pages are cached and refreshed by the engine's ping or every 10 minutes. If the engine is down, the last good page keeps being served.

Not done on the site: a Blog link in the navbar data (`data/navigation.ts`), and a visible link from posts to service pages beyond what the article text includes.

---

## 8. Data map (collections you will see in Atlas)

Shared/Engine 1: `topics`, the Topic Registry, run records, SERP cache, `usageLogs`, settings. Engine 2: `articles`, `articleRevisions`. Engine 3: `seoStates`, `seoPackets`, `seoSlugs`. Engine 4: `pubStates`, `pubImages`, `pubSnapshots`, `pubPosts`, `pubSettings`. (Engine 1 collection names: confirm in `src/lib/db/` and `docs/03`; I did not re-list them this session.)

## 9. Testing and delivery method (keep doing this)

- Every change is a patch zip built and verified on a **pristine copy** of your repo: `npm run check` (typecheck, lint, all tests), plus `npm run build`. Last known result: **745 tests passing** (Engine 4 patch plus fix 1).
- Integration tests against a real database exist (`npm run test:db`) but only run when `MONGODB_DB` contains "test". **Your live database is named `nafrok_engine_test`, so do not run `test:db` against it.**
- Mutation spot-checks and an independent fresh-agent review were used on Engine 4; do the same for big changes.
- The sandbox cannot reach Cloudinary, MongoDB, Inngest or Azure, so those parts are always proven on your machine.

## 10. Costs observed

Azure spend for the whole month of testing was a few rupees (Terra about ₹3.5 for 7 requests, Luna about ₹0.6 for 11). One article end to end is roughly `$0.04` to `$0.05`. Real spend is Engine 2 writing. At 8 articles a week that is about `$1.50` to `$2` a month, well under the `$5` cap, **but** Azure for Students and Vercel Hobby both restrict commercial use. Check both terms before you rely on this for business traffic.

---

## 11. Risks and honest caveats

1. **Dependencies:** Next.js 16.4.4 in this repo has a known advisory (16.5.1 recommended) and `npm audit` lists 15 issues (including the MongoDB driver). Do **not** run `npm audit fix --force` (it proposes downgrading Inngest to 0.3.0 and would break pipelines). Do it as its own small tested patch.
2. **Database name:** a live database called `nafrok_engine_test` invites an accident. Safest fix: create a properly named database, copy data, change `MONGODB_DB`, keep the "test" one for tests only.
3. **Content quality is the real risk.** Search engines treat mass-produced thin content as spam. Human review, real proof and a real author are what separate this system from that. See the SEO plan file.
4. **Image uploads** are capped at 4 MB because Vercel limits request size. Direct browser-to-Cloudinary upload would remove the cap (bigger change).
5. **Unpublished posts** return 404 on the site, not 410.
6. **Prices unverified** in three config files, so cost numbers are estimates.
7. **Single admin login** shared by everything. Fine for one founder; revisit if others join.

## 12. Backlog, in the order I would do it

1. Security patch (Next 16.5.1, MongoDB driver) with tests. Both repos.
2. Rename the database; verify Luna and Terra prices and set `verified: true`.
3. Real writing pack (voice, facts, samples) and brand facts that now exist on the site (case studies). See SEO plan part B.
4. Set `config/engine-3/links.json` statuses to `live` for pages that exist; add industries and case studies as link targets; add the publisher logo URL.
5. Replace STARTER seeds, competitors and feeds in Engine 1 with real ones (SEO plan part 4).
6. Submit the sitemap in Google Search Console and Bing; set `INDEXNOW_KEY`.
7. Engine 5: monitoring and audit (Search Console feedback: impressions, clicks, position per post, refresh queue). `src/engines/audit` is the reserved place.
8. E3-6 live proof with a new article that has an FAQ; sweeper observation for a week.
9. Direct-to-Cloudinary uploads; 410 for taken-down posts; navbar Blog link.

## 13. Starting a new session with Claude

Paste something like: *"Context files attached (07 engine context, 01 design, 02 infrastructure). Current task: <one line>. Do not change Engines 1 to 3 logic. Build as a patch zip, verify on a clean copy, and tell me what you could not test."* Attach the repo zip made with `git archive --format=zip -o nafrok-code.zip HEAD` (only committed files; never `.env.local`). Say "don't assume; ask for the file" when logic is unclear.
