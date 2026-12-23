# Engine 4: Review, Approval and Publishing: Build Blueprint

**Stage file 06 · Version 1.1 (built and reviewed) · 2026-12-22 · Replaces** the Engine 4 sketch in file 01 (section 9) and the Engine 4 backlog in `ENGINE-3-SESSION-HANDOFF.md` (section 7). Where this file and those disagree, this file wins.
**Attach in a new chat with:** `01` design doc, `02` infrastructure doc, `ENGINES-1-2-PIPELINE-CONTRACT.md`, `05-engine-3-seo-build-v3.md`, this file, and the Stage Log at the bottom.
**Legend:** **[DECIDED]** you said it · **[RECOMMENDED]** my call, change it if you disagree · **[PENDING]** needs you · **[VERIFY]** I could not check it from here.

---

## 1. What Engine 4 is, in one paragraph

Engine 4 is the last gate before a post is public. It takes one drafted article (Engine 2) and its SEO packet (Engine 3), makes you attach and confirm an image, shows you **exactly** what the public will get, records your approval, and then publishes it now or at a time you choose. Publishing freezes a **snapshot** (the article text, every SEO tag, the structured data, the image links, the dates) and serves it to nafrok.com through a read-only, token-protected API. **Engine 4 uses no AI model and costs nothing to run.** It never edits the article body and never changes an SEO field: to change anything you go back to the Engine 2 editor or the Engine 3 screen, and the approval is cancelled automatically.

The one rule behind every design choice below: **what you approved is exactly what goes live.** The approval stores a fingerprint of the full public content. If anything that the public would see changes afterwards (article text, SEO packet, image, alt text, author links), the fingerprint no longer matches and publishing is refused until you approve again.

---

## 2. Decisions

### 2.1 From you (2026-12-16)
| # | Decision |
|---|---|
| D1 | The blog lives at `nafrok.com/blog`. The nafrok.com site structure is being built separately; Engine 4 only provides data and a contract (section 11). **[DECIDED]** |
| D2 | Images go to Cloudinary. The three variables (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) exist. Engine 4 owns upload, validation and every image address. **[DECIDED]** |
| D3 | Complete tag set: title, description, canonical, robots, Open Graph (Facebook, LinkedIn, WhatsApp), Twitter/X card, article tags, image tags, JSON-LD (section 8). **[DECIDED]** |
| D4 | Founder trust links (LinkedIn, GitHub, email, NAFROK) travel with every post (section 9). **[DECIDED]** |
| D5 | Both **publish by hand** and **scheduled publishing** are in version 1. **[DECIDED]** |
| D6 | Engine 4 is built phase by phase from this file, each phase tested before the next. **[DECIDED]** |

### 2.2 From me (change any of them)
| # | Decision | Why |
|---|---|---|
| R1 | Engine 4 gets **no model**. Everything is code. | Publishing decisions must be predictable. Nothing to spend, nothing to hallucinate. |
| R2 | nafrok.com reads posts through a **read-only HTTP API with a token**, not from the database. | The site never holds database credentials. Drafts cannot leak because the filter is on the server. |
| R3 | The API returns **Markdown**, plus a ready-made list of head tags and JSON-LD. The site renders the Markdown. | The site owns its design. Head tags are complete and tested here, so the site just prints them. |
| R4 | Image **upload goes through the engine** (a route handler), cap **4 MiB**, then Cloudinary. | Vercel functions accept only about 4.5 MB of request body **[VERIFY on your plan]**. Server-side checks cannot be bypassed from the browser. |
| R5 | Approval is bound to a **content fingerprint** (section 6), not to a revision number only. | Catches every kind of change, including ones nobody thought of. |
| R6 | **Scheduled** posts are found by a sweeper every 10 minutes, not by one sleeping job per post. | File 01 section 9.5. A post can go live up to 10 minutes after the chosen time. Keeps Inngest usage small **[VERIFY free-plan limits]**. |
| R7 | Slugs are **frozen at publish** and never reused, even after unpublishing. | A live address must never change or point at another article. |
| R8 | Engine 4 **does not write** `articles`, `topics` or any Engine 1 to 3 collection, with **one narrow exception** (section 3.2). | Keeps your independence rule. |
| R9 | Internal links in the body are **checked live** (HTTP) at approval and again at publish. | The call-to-action link points at nafrok.com pages that may not exist yet. A dead link on a public post is an SEO defect. |
| R10 | `NAFROK` in the author links uses `https://nafrok.com` (the site's canonical host), not `www`. | Every canonical, Open Graph and JSON-LD address uses the non-www host. Make `www` redirect to non-www (or the reverse), one of them only. |

---

## 3. Boundaries

### 3.1 What Engine 4 reads and writes
| Collection | Owner | Engine 4 access |
|---|---|---|
| `articles`, `articleRevisions` | Engine 2 | **read only** (`find`, `findOne`) |
| `seoStates`, `seoPackets` | Engine 3 | **read only** |
| `pubStates` | Engine 4 | read and write: one row per article, the workflow pointer |
| `pubImages` | Engine 4 | read and write: one row per uploaded image |
| `pubSnapshots` | Engine 4 | insert only: immutable published versions |
| `pubPosts` | Engine 4 | read and write: the live index the public API reads |
| `pubSettings` | Engine 4 | read and write: the pause switch (starts **paused**) |

Engine 4 imports **no code, schema, config or repository** from Engines 1, 2 or 3. It states what it reads in its own `src/engines/publish/contract.ts` (the same pattern Engine 3 uses), and names the upstream collections as plain strings.

### 3.2 The one exception: slug freeze
Engine 3's slug ledger (`seoSlugs`) already has a `frozen` state that Engine 3 obeys, and its code comment says Engine 4 sets it at publish. Engine 4 therefore performs exactly one conditional write there, in one file (`src/lib/db/pub-slug-freeze.ts`): *this article's active slug row → `state: "frozen"`*. A test pins the exact form of that write, and a boundary test fails if any other file mentions `seoSlugs`. If this write ever fails, nothing breaks: Engine 4 has its own authority (`pubPosts` has a unique slug, and the gate refuses a slug change on a live post).

### 3.3 Shared infrastructure Engine 4 may use
Database client, admin login (`requireAdmin`), Inngest client, environment reader, admin UI components. Nothing else is shared. Engines 1 to 3 never import Engine 4 (lint rule plus `tests/unit/pub-boundary.test.ts`, both directions).

---

## 4. The workflow

```
Engine 2: article drafted ─▶ Engine 3: SEO packet ready
                                   │
        ┌──────────────────────────▼───────────────────────────┐
        │ ENGINE 4                                              │
        │  upload image ─▶ confirm alt text ─▶ review preview   │
        │        │                                  │           │
        │        └──────────▶  APPROVE  ◀───────────┘           │
        │      (gate passes, byline confirmed, fingerprint saved)│
        │                       │                               │
        │        ┌──────────────┴──────────────┐                │
        │   Publish now                 Schedule (IST)          │
        │        └──────────────┬──────────────┘                │
        │                  PUBLISHING (re-check everything)     │
        │                       │                               │
        │     snapshot saved · post goes live · slug frozen     │
        │                       │                               │
        │      tell nafrok.com (revalidate) · tell Bing (IndexNow)
        └───────────────────────┬───────────────────────────────┘
                                ▼
                  nafrok.com/blog reads GET /api/public/...
```

### 4.1 States (in `pubStates`)
`status` is the **next action's** state; `live` describes what the public currently sees. They are separate so a published post can have an update in progress.

| `status` | Meaning | Allowed next |
|---|---|---|
| `draft` | Nothing approved (may still be live) | upload/replace image, confirm alt, approve |
| `approved` | Approval recorded, fingerprint saved | publish now, schedule, withdraw |
| `scheduled` | Approved and a time chosen | change time, cancel schedule (back to `approved`), withdraw |
| `publishing` | A run holds the claim (lease 10 min) | ends as `draft` (success, `live` set) or `held` |
| `held` | A publish attempt was refused (reason stored) | fix, then approve again |

| `live.state` | Meaning |
|---|---|
| (none) | Never published |
| `live` | In the public API |
| `unpublished` | Taken down. API answers **410 Gone**. Slug stays reserved forever. |

Every change is a **conditional update** on the expected status (and, for runs, the run id), so a repeated click, a repeated event or a late step changes nothing.

### 4.2 After publishing: updates
Edit the article in Engine 2 (new revision) → Engine 3 prepares a new packet → the Publish screen shows **Update available** → you review, approve, publish. The post keeps its address and its `datePublished`; `dateModified` becomes the new publish time; the snapshot version goes up by one; older versions stay for history. Publishing the same fingerprint again is refused ("nothing changed").

---

## 5. The gate: checks before approval and again before publishing

Computed by code from live data each time. **Hard** checks cannot be overridden. **Acknowledgeable** checks need a typed reason that is stored with the approval (who, when, why, which revision). **Info** is shown only.

| ID | Check | Kind |
|---|---|---|
| P1 | Article exists and is `drafted` (Engine 2's own checks passed) | hard |
| P2 | Engine 3 state is `ready` and points at an existing packet | hard |
| P3 | The packet belongs to the article's **current** revision (not stale) | hard |
| P4 | The packet fits Engine 4's contract view; its checks passed; it carries the BlogPosting and BreadcrumbList blocks | hard |
| P5 | No `[VERIFY` marker left in the body | hard |
| P6 | An image is attached and valid (size, type, dimensions confirmed by Cloudinary) | hard |
| P7 | Alt text is present (at most 125 characters) and **you ticked "matches the image"** | hard |
| P8 | The slug is free (no other post owns it) and, if the post is live, **unchanged** | hard |
| P9 | The finished head tags and JSON-LD pass Engine 4's own validator (all required tags present, URLs absolute https, dates valid, and the canonical address is exactly `<site>/blog/<slug>`) | hard |
| P10 | You ticked "I have read this article and it may carry the byline A H Khan" (approval only) | hard |
| A1 | The article was written with the **placeholder writing pack** | acknowledgeable |
| A2 | No publisher logo address in Engine 3's publish config | acknowledgeable |
| A3 | A link in the body (or an included related link) does not answer with a normal page | acknowledgeable |
| A4 | No author profile URL in Engine 3's packet | acknowledgeable |
| I1 | Related links omitted because their pages are placeholders in Engine 3's link list | info |
| I2 | Warnings Engine 3 recorded on the packet | info |

Engine 3's own `publishBlockers` list is shown for transparency, but Engine 4 recomputes everything itself and does not trust it.

---

## 6. Approval = content fingerprint

On approval Engine 4 builds the full public snapshot **without dates**, serialises it in a stable order, and stores its SHA-256 (`contentHash`) in the approval together with who approved, when, the article revision, the SEO packet id, the image id, the alt text, and any acknowledged items with reasons.

At publish time the snapshot is built again from live data. If the new hash differs, the post is **not** published; the state becomes `held` with reason `approval_stale` and the Publish screen says what to do. Included in the hash: title, body, summary, every SEO field, social text, tags, category, related links, author and author links, publisher, image id, alt, and all head tags and JSON-LD **except date fields**.

---

### 6.1 Recovering from a hold
A hold is never a dead end. Whatever the reason (stale approval, a paused engine, a taken slug, a run that died), the Publish screen shows the reason, and you **approve again** (or withdraw). A held run may have left a snapshot behind that never went live; the next publish reuses it if the content is identical, or uses the next free version number if not (version numbers can therefore have gaps; old snapshots are never changed or deleted).

## 7. Images (Cloudinary)

### 7.1 Flow
1. On the article's Publish screen you choose a file and press **Upload**. The browser posts a normal form to an admin-only route (`/api/publish/images`).
2. The server checks: you are signed in; the request comes from the same site; the request states its size (a browser form always does); the article is drafted; the size is at most **4 MiB**; the file type is JPEG, PNG or WebP **by its first bytes** (not by its name).
3. The server signs and sends the upload to Cloudinary with a generated id (`blog/img_<uuid>`, never your file name). Overwrite is off.
4. Cloudinary's reply gives the real width, height, bytes and format. Engine 4 requires **at least 1200 × 630 px** and at most 8000 px on a side. If the image fails, Engine 4 **deletes it from Cloudinary** and tells you why.
5. A `pubImages` row is saved; the article's pointer moves to it. Uploading a new image replaces the pointer and **cancels any approval**. The old image stays in `pubImages` (and in Cloudinary) so a published version never breaks.
6. You see a preview, read Engine 3's image brief and suggested alt text, edit the alt text, and tick **"the alt text matches this image"**.

### 7.2 Address recipes (all built by code from the stored id and version)
| Use | Recipe | Why |
|---|---|---|
| Social card (Open Graph, X) | 1200 × 630, fill, auto gravity, **JPEG**, auto quality | The size Facebook and LinkedIn recommend; X crops it for its large card. JPEG because some crawlers ignore WebP and AVIF. |
| JSON-LD 16:9 | 1280 × 720 | Google asks for 16:9, 4:3 and 1:1, each at least 50,000 pixels (file 05 v2). |
| JSON-LD 4:3 | 1200 × 900 | same |
| JSON-LD 1:1 | 1200 × 1200 | same |
| Page hero | width 1600, no crop, automatic format and quality | For the site. |
| List card | 800 × 450, fill, automatic format and quality | For the blog index. |

JSON-LD crops use "limit fill", so a smaller source is never stretched. WhatsApp is commonly reported to skip previews for images above roughly 300 KB **[VERIFY with your first real image]**; the social recipe uses automatic quality and a 1200-pixel width, which usually stays under that. Open the first social URL once and check the file size.

### 7.3 Environment
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (names only here; values only in `.env.local` and Vercel). The secret never leaves the server and never appears in any API answer. `npm run pub:cloudinary-check` calls Cloudinary's ping to confirm the three values work, and prints no secret.

---

## 8. The complete tag set

Built by code from the approved packet and the image. The API returns them as a list the site can print as they are (section 11), and the Publish screen shows them all.

### 8.1 Head tags
| Tag | Value from |
|---|---|
| `<title>` | packet `titleTag` |
| `description` | packet `metaDescription` |
| `robots` | packet `robots` (`index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1`) |
| `link rel=canonical` | packet `canonicalUrl` |
| `author` (meta) and `link rel=author` | author name, author URL |
| `link rel=alternate` (RSS) | `<site>/blog/rss.xml` (the site must serve it; section 11.4) |
| `og:type` = `article` · `og:site_name` · `og:locale` = `en_IN` · `og:url` · `og:title` · `og:description` | packet social fields and canonical |
| `og:image` · `og:image:secure_url` · `og:image:type` · `og:image:width` · `og:image:height` · `og:image:alt` | social image recipe and confirmed alt text |
| `article:published_time` · `article:modified_time` | publish dates (ISO 8601 with `+05:30`) |
| `article:author` | author profile URL |
| `article:section` | category name |
| `article:tag` (one per tag, at most 4) | tags |
| `twitter:card` = `summary_large_image` · `twitter:title` · `twitter:description` | packet social fields |
| `twitter:image` · `twitter:image:alt` | social image and alt |
| `twitter:site` · `twitter:creator` | only if you set handles in the presentation config (empty today **[PENDING: optional]**) |
| `fb:app_id` | only if set in the config (not needed for sharing) |

Not emitted, on purpose: `meta keywords` (search engines ignore it and it shows competitors your targets), `hreflang` (one language), `og:image` variants for other ratios.

### 8.2 JSON-LD (three blocks at most)
1. **BlogPosting** from Engine 3 (headline, description, mainEntityOfPage, author, publisher, inLanguage, keywords, articleSection, wordCount), **plus** `image` (the three ratios), `datePublished`, `dateModified`, and the author's `sameAs` links.
2. **BreadcrumbList** from Engine 3 (Home › Blog › Article).
3. **FAQPage** only if Engine 3's FAQ switch is on (off by default; Google stopped showing FAQ rich results).

The sample you pasted is exactly the block Engine 3 produces **before** publish. It correctly lacks `image`, `datePublished`, `dateModified` and `sameAs`; Engine 4 adds them. Its description ends mid-sentence ("and where other practice") because that packet came from the free stand-in drafter; the real Luna/Terra drafter writes whole sentences (checked on 2026-12-14).

---

## 9. Founder trust links

Two places, one source (`config/engine-4/presentation.json`):

| Where | What |
|---|---|
| JSON-LD `author.sameAs` | LinkedIn profile, GitHub profile, ahmedhussainkhan.me (the personal site is also the author's own `url`) |
| API field `authorLinks` (for a visible author box on the post) | LINKEDIN, GITHUB, EMAIL (`mailto:`), NAFROK, exactly as you listed them |

The email is **not** put into structured data. It is only in `authorLinks`, so it is public only if the site chooses to print it. The config loader refuses to start if a LinkedIn or GitHub address in `sameAs` is missing from `authorLinks` (tested in `tests/unit/pub-modules.test.ts`), so the two lists cannot drift apart.

---

## 10. Data (Engine 4's own collections)

| Collection | Key fields | Indexes |
|---|---|---|
| `pubStates` | `_id` `<siteId>:<articleId>`, `status`, `imageId`, `alt` {text, confirmed}, `approval` {at, by, articleRevision, packetId, imageId, contentHash, acknowledged[]}, `publishAt`, `runId`, `crashes`, `failure`, `live` {state, version, snapshotId, articleRevision, slug, firstPublishedAt, lastPublishedAt}, `history[]` (last 40) | unique `siteId+articleId`; `siteId+status+publishAt` |
| `pubImages` | `_id` `img_<uuid>`, `articleId`, `publicId`, `version`, `width`, `height`, `bytes`, `format`, `createdAt` | `siteId+articleId` |
| `pubSnapshots` | `_id` `pst_<articleId>_<version>`, the complete public content, `contentHash`, approval summary, dates | unique `siteId+articleId+version` |
| `pubPosts` | `_id` `<siteId>:<slug>`, `articleId`, `state` (`live`/`gone`), `snapshotId`, `version`, list summary (title, description, category, tags, card image, alt, reading minutes), `publishedAt`, `modifiedAt` | unique `articleId`; `siteId+state+publishedAt` |
| `pubSettings` | `paused` (starts true), `updatedAt`, `updatedBy` | `_id` |

Snapshots are **never updated**. Dates: `publishedAt` is the moment the publish run completes (UTC in the database, `+05:30` in every public text).

---

## 11. The public API and the contract for nafrok.com

### 11.1 Rules
- Every route needs `Authorization: Bearer <PUBLIC_READ_TOKEN>` (32+ characters, compared in constant time). Without the variable set, every route answers **503** (fail closed).
- Only `live` posts are ever returned. An unpublished slug answers **410**. Unknown: **404**.
- Responses are `Cache-Control: no-store`; the site caches on its side (for example Next's `revalidate`).
- Nothing internal is returned: no approval data, no emails of the admin, no ids of upstream records, no Cloudinary secret.

### 11.2 Routes
| Route | Answer |
|---|---|
| `GET /api/public/posts?limit=20&cursor=…` | `{ posts: [summary…], nextCursor }` newest first; limit at most 100 |
| `GET /api/public/posts/<slug>` | the full post (below) |
| `GET /api/public/sitemap` | `{ blogIndexLastmod, entries: [{ loc, lastmod }] }` for the site's sitemap |
| `GET /api/public/rss` | RSS 2.0 XML (latest 20) |

### 11.3 Full post (fields)
`slug`, `canonicalUrl`, `title` (H1), `summary`, `bodyMarkdown`, `headings[]` (level, text, id), `faq[]`, `sources[]` (title, url), `wordCount`, `readingMinutes`, `category` (id, name), `tags[]` (id, label), `publishedAt`, `modifiedAt`, `image` {`alt`, `width`, `height`, `urls`: hero, card, social}, `author` {name, jobTitle, url, sameAs[]}, `authorLinks[]` {label, url}, `publisher` {name, url, logoUrl?}, `relatedLinks[]` {title, url}, `head` {`title`, `tags[]`}, `jsonLd[]` (objects), `version`.

`head.tags` is a flat list: `{ tag: "meta", attrs: { property|name, content } }` or `{ tag: "link", attrs: { rel, href, … } }`. The site prints each one in `<head>`, and prints each `jsonLd` object as `<script type="application/ld+json">` with `<` written as `<`.

### 11.4 What the site must do (written down so nothing is assumed)
1. Render `bodyMarkdown` with **raw HTML turned off**. Engine 2 only produces: `##`/`###` headings, paragraphs, `-` lists, tables, and one link. Anything else should be shown as plain text.
2. Serve `/blog` (the index from `/api/public/posts`), `/blog/<slug>`, and `/blog/rss.xml` (proxy of `/api/public/rss`).
3. Add the blog entries from `/api/public/sitemap` to its `sitemap.xml`, and answer **410** for slugs the API reports gone.
4. Optional: `POST` receiver for revalidation (11.5). Without it, set a short cache time and posts appear after it expires.
5. Redirect one of `www.nafrok.com` / `nafrok.com` to the other (the engine assumes **non-www**).

### 11.5 Telling the site and Bing
After publish, update or unpublish, a separate Inngest function (`engine4-notify`, retried with back-off, never blocks publishing) does two optional things:
- **Revalidate:** `POST $SITE_REVALIDATE_URL` with header `x-revalidate-secret: $REVALIDATE_SECRET` and body `{ "paths": ["/blog", "/blog/<slug>"], "sitemap": true }`. Skipped if the URL is not set.
- **IndexNow:** one `POST` to `https://api.indexnow.org/indexnow` with the post URL. Needs `INDEXNOW_KEY` **and** the site serving `https://nafrok.com/<key>.txt`. Skipped if the key is not set. IndexNow reaches Bing and some other engines, **not Google**; for Google, rely on the sitemap and Search Console.

---

## 12. Scheduling

- You pick a date and time **in IST** (Asia/Kolkata); the database stores UTC. Allowed range: 2 minutes to 180 days ahead.
- The sweeper (`engine4-publish-sweep`, cron every 10 minutes) asks for posts that are `scheduled` and due, five at a time, and sends one publish request each (event id built from article, approval and time, so a repeat is harmless). It also re-queues a publish run that died halfway (lease 10 minutes, at most 2 takeovers, then `held` with reason `crashed`).
- A scheduled publish runs the **full gate and the fingerprint check again**. If anything changed, the post is **not** published, becomes `held`, and says why.
- The pause switch stops manual and scheduled publishing alike.

---

## 13. Admin screens (`/publish`)

| Screen | Content |
|---|---|
| **/publish** (list) | Newest 50 drafted articles with their SEO readiness and publish status in plain words (Needs SEO, Needs image, Ready to approve, Approved, Scheduled for…, Live, Update available, Held, Unpublished); counts; the pause switch |
| **/publish/<article>** | Status and next action; the checklist (hard / acknowledge / info); image upload, preview and alt confirmation; **previews**: Google result, Facebook/LinkedIn/WhatsApp card, X card; every head tag; the final JSON-LD; the exact public JSON; link to the full article text; approval form (byline tick, acknowledgements with reasons); Publish now / Schedule / Cancel / Withdraw / Unpublish; history |

Every page, route and action calls `requireAdmin()` (enforced by `tests/unit/admin-guard.test.ts`; the public API routes are checked by a second rule: each must call the token check).

---

## 14. Configuration and environment

`config/engine-4/limits.json`: master switch; image rules (max bytes 4 MiB, min 1200 × 630, max side 8000, types); schedule window; page sizes; link-check timeout and redirect limit; lease and crash limits.
`config/engine-4/presentation.json`: social image recipe; JSON-LD ratios; list/hero recipes; locale; optional X handles and Facebook app id; author `sameAs`; `authorLinks`; RSS title and description.

| Variable | Needed for | Required |
|---|---|---|
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | images | for publishing |
| `PUBLIC_READ_TOKEN` (32+ characters) | public API | for the site |
| `SITE_REVALIDATE_URL`, `REVALIDATE_SECRET` | telling the site | optional (both or neither) |
| `INDEXNOW_KEY` | telling Bing | optional |

Set them in `.env.local` **and** Vercel, then redeploy. The site needs `PUBLIC_READ_TOKEN` and the engine's address.

---

## 15. Build phases

Each phase ends with `npm run check` green and a clean-copy check. Nothing touches Engines 1 to 3 except the lint/boundary lists (adding Engine 4 to their "never import" rules) and the admin-guard test (adding the public API rule).

| Phase | Build | Tests | Exit |
|---|---|---|---|
| **E4-0 Foundations** | config files and schemas; environment schemas; contract views of upstream records; ports; collections and indexes; `pub:db-init` (paused); pause switch; boundary rules and tests; in-memory test doubles | config validation, broken-config cases, boundary tests both directions, contract tests on the real sample article | check green; `pub:config` prints the settings |
| **E4-1 Gate, snapshot, approval** | gate P1 to P10 and A1 to A4; head tags; final JSON-LD and its validator; image address recipes; snapshot builder and fingerprint; state machine; approve / withdraw; `pub:preview` | one test per check, fingerprint changes on every input, tag completeness, JSON-LD round trip, no dates in the hash | the sample article yields a full candidate with all tags |
| **E4-2 Images** | Cloudinary client (signed upload, delete, ping) with an injectable `fetch`; upload route; validation; replace; alt confirmation; `pub:cloudinary-check` | the signature checked against Cloudinary's documented example, bad type, oversize, too small (and deleted), host errors | **you** upload a real image; the three crops open in a browser |
| **E4-3 Publish** | publish run (claim, re-check, snapshot, live index, slug freeze, finish); schedule and cancel; unpublish; sweeper; crash takeover; notify function; Inngest wiring | double click, crash at each step, stale approval, slug taken, paused, schedule due and not due | a post goes live and a scheduled one publishes within 10 minutes |
| **E4-4 Public API and feeds** | token check; list, detail, sitemap, RSS; response shaping | 401/503/404/410, drafts never returned, no internal field leaks, RSS escaping | `curl` with the token returns the post |
| **E4-5 Admin screens** | `/publish` list and detail, forms, previews, nav entry | action tests, guard test | you click through the whole path |
| **E4-6 Live proof** (you and me) | real article through every step; validators; nafrok.com reads the API; dependency security patch | n/a | exit criteria below |

### 15.1 Exit criteria for version 1
1. One real article goes: image → approve → schedule → live → visible at `nafrok.com/blog/<slug>`.
2. Google's Rich Results Test and the Schema Markup Validator accept the JSON-LD; Facebook's Sharing Debugger and LinkedIn's Post Inspector show the card with the image; a link pasted into WhatsApp and into a draft X post shows a card (X's own card validator has been retired, as far as I know).
3. Editing the article after approval **blocks** publishing until re-approved (tested live once).
4. Unpublish answers 410 and the post leaves the sitemap and RSS.
5. Pausing Engine 4 stops a due scheduled post, and resuming lets it go out.
6. No article text or SEO field was ever changed by Engine 4.

---

## 16. How each part is verified (kept honest)

| Verified by | Parts |
|---|---|
| Unit tests on a clean copy (no network, no database, no cost) | everything in section 15 except the rows below |
| Cloudinary's **documented** signature example | upload signing (the algorithm; not a real upload) |
| **Only you can verify** | a real Cloudinary upload and the three crops; real MongoDB indexes; Inngest functions after re-sync; the pages on nafrok.com; Rich Results Test and the share debuggers; WhatsApp preview size; Vercel's body limit on your plan |

---

## 17. Risks and controls

| Risk | Control |
|---|---|
| Something changes between approval and publish | fingerprint check; `held`, never silently published |
| Double publish (double click, repeated event) | conditional state update with a run id; snapshot id is deterministic; unique indexes |
| Crash halfway through a publish | lease, takeover (max 2), every write idempotent; snapshot reused if its hash matches |
| A live address changes or is reused | slug frozen at publish; `pubPosts` unique slug; gate P8; Engine 3 freeze |
| Dead call-to-action link on a public post | live link check at approval and publish (A3) |
| Bad upload (wrong type, huge, tiny, disguised) | first-bytes type check, size cap, Cloudinary-reported dimensions, delete on failure |
| Public API leaks a draft or an internal field | reads only `pubPosts` and `pubSnapshots`; response shaped by an allow-list; tests |
| Token leaked | rotate `PUBLIC_READ_TOKEN` (one variable on each side); nothing sensitive is behind it |
| Publish notification fails | separate retried function; publishing already done; site catches up at its next cache expiry |
| Engine 3 and Engine 4 disagree about a slug | Engine 4 refuses and says which override to reset |
| Production use of free tiers | **[PENDING]** Azure for Students terms and Vercel Hobby are non-commercial. Check before real publishing. |

---

## 18. Open items for you

1. **Publisher logo** address (HTTPS) for Engine 3's publish config; until then A2 must be acknowledged on each post.
2. **Replace the placeholder writing pack**; until then A1 must be acknowledged.
3. **X handle** (`twitter:site`, `twitter:creator`) and a LinkedIn **company page** for the publisher's `sameAs`, if you want them. Optional.
4. **Make nafrok.com serve** the routes in 11.4 and set `PUBLIC_READ_TOKEN` there.
5. **Choose www or non-www** for nafrok.com and redirect the other.
6. **Dependency security patch** (Next.js 16.5.1 and the MongoDB driver, found by `npm audit` on 2026-12-14): do before anything is public. I have not applied it.
7. **Commercial terms:** Azure for Students and Vercel Hobby, before real publishing.

---

## 19. Build status (2026-12-22)

| Phase | Status |
|---|---|
| E4-0 Foundations | built, tested |
| E4-1 Gate, snapshot, approval | built, tested |
| E4-2 Images | built; unit-tested with a fake Cloudinary; **real upload not yet run (you)** |
| E4-3 Publish, schedule, unpublish, sweeper, notify | built, tested with crash and race cases; **Inngest and MongoDB behaviour not yet run (you)** |
| E4-4 Public API and feeds | built, tested; **not yet called by nafrok.com** |
| E4-5 Admin screens | built; typechecked, linted and compiled; **not yet clicked through (you)** |
| E4-6 Live proof | open (section 15.1) |

An independent reviewer read the code cold and found 2 important and 8 minor issues; all important ones and most minor ones are fixed and have regression tests. Known and accepted: the slug-freeze write is not retried if it fails once (Engine 4's own post index is the authority); the in-memory test store has no compare-and-set (`tests/integration/pub-store.test.ts` covers the real conditions on a test database via `npm run test:db`).

## 20. Stage Log (paste into every new chat)

```
STAGE LOG — Engine 4 (publishing)
Blueprint: 06-engine-4-publishing-build.md v1.0 (2026-12-16)
Current milestone: E4-0 to E4-5 built in one patch (engine4-v1.zip, 738 tests); E4-6 live proof not started
Decided: nafrok.com/blog; Cloudinary; both manual and scheduled publishing; founder links; no model in Engine 4
Boundary: Engine 4 reads articles, articleRevisions, seoStates, seoPackets; writes only pub* collections, plus the one slug-freeze write on seoSlugs
Your steps after applying: set env vars, npm run pub:db-init, pub:cloudinary-check, re-sync Inngest, pub:resume, upload one image
Open: section 18
```
