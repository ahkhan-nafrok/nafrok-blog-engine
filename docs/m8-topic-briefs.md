# M8: Phase B, the topic brief (Patch 10)

When you approve a topic on **Topics**, Engine 1 builds a **Topic Packet** (the brief Engine 2 will write from) and you read it on **Briefs**. Nothing is written until you approve a finished brief.

## How it works (one approved topic at a time, fresh context)

1. Approve a topic -> event `engine1/topic.approved` -> Inngest function `engine1-topic-brief` (concurrency 1, 2 retries for technical errors only).
2. **start**: does nothing unless the engine is un-paused and the topic is `approved`. A repeated event is harmless.
3. **serp**: one live search for the keyword (budget id `brief-<topicId>`, tier `phase_b`: planned 2, cap 4). Shares the weekly and monthly SERP caps.
4. **page-1..5**: up to 5 results from distinct sites (not nafrok.com, no PDFs/Office files). Google `/goto` links are resolved first; then robots.txt, 1 request per second per site, size cap. **Only the title and H1-H3 headings are read, never body text.** A heading that looks like an instruction to a model is dropped.
5. **brief**: one Luna call (stage `e1_brief`). The model never writes URLs, dates, figures, keywords or headings itself: it **picks ids** from lists the code supplies, and a key-fact quote is kept only if it appears word for word in the source it cites.
6. **finish**: the packet is built from data, the Quality Gate Q1-Q12 runs, then the packet is saved and the topic moves `approved -> brief_ready` (conditional, history entry by `system`).

A failed attempt **never changes the topic's status**: it stays `approved`, the reason is stored in `topic.brief` and shown on Briefs with a **Try again** button. Nothing re-runs by itself.

## Quality Gate (all rules run; every failure is listed)

| Rule | Implementation notes |
|---|---|
| Q1 | Zod schema `TopicPacket` |
| Q2 | primary keyword appears (whole words, ignoring case/punctuation) in description or title |
| Q3 | 3-5 sentences and 40-120 words (thresholds.json) |
| Q4 | mustCover 5-10, mustAvoid >= 1, secondary keywords <= 8 |
| Q5 | each key fact cites a source that is in `sources`, with a retrieval date |
| Q6 | secondary keywords and questions must be in the recorded SERP related searches / People-also-ask (`trail`) |
| Q7 | every number in description or mustCover must appear in a key fact, an evidence entry or the keyword |
| Q8 | **DECISION (provisional):** counted as distinct SITES among pages read (`minIndependentSourceKinds` = 2). Fewer is not a failure: the packet gets `thin_evidence` and a banner on the preview |
| Q9 | registry re-check against every other topic. **DECISION:** an overlap you were already shown when approving (same matched topics) is accepted; anything new fails |
| Q10 | regulatory topics need a source on a feeds.json `primary: true` host or a `.gov.in`/`.nic.in`/`.gov` host. `feeds.json` has no sources today, so only government domains count |
| Q11 | trending topics need `expiresAt` in the future and a topic source seen within `freshnessWindowDays` (14) |
| Q12 | prompt-injection patterns in any stored text (`src/tools/text/untrusted.ts`) |

## Screens

- **Briefs**: Ready to read / Approved, waiting for a brief (failure reasons, the rejected brief for inspection, **Make brief now / Try again**) / Approved for writing.
- **Brief preview** (`/briefs/<topicId>`): description, reader, angle, CTA, must cover / avoid, keywords, questions, outline gaps, key facts with sources, pages read and their headings. **Approve for writing** (topic -> `queued`) or **Send back** (note required; topic -> `approved`). Editing fields is not built.
- **Dashboard**: new "Briefs ready" count. Fixed: the runs table "Shortlisted" column showed 0 (it read the wrong key); it now shows how many topics the run shortlisted when it finished.

## Commands

```
npm run brief:run -- --list                    # approved / ready / queued topics with their ids
npm run brief:run -- --topic=top_<uuid>        # build one brief locally (same code as Inngest); prints the packet
npm run brief:run -- --topic=top_<uuid> --show # only print what is stored
```
Add to package.json `scripts`: `"brief:run": "tsx --env-file=.env.local scripts/brief-run.mts"`.
Cost per brief: 1 SERP credit (at most 4) and 1 model call (about 3k tokens in, 0.6k out on Luna). Needs the engine un-paused.

## Acceptance (done when 3 real approved topics produce packets that pass the gate and you would give each to a writer)

1. Apply the patch, `npm run check`, `npm run build`, push.
2. Approve one topic on Topics. Watch Inngest: function `engine1-topic-brief`, steps start, serp, page-1.., brief, finish.
3. Open Briefs: the brief appears under Ready to read. Read it critically (reader, problem, questions, limits named? invented facts? sensible sources?).
4. Paste: the Inngest run, the packet (`npm run brief:run -- --topic=... --show`), and anything that failed the gate. Repeat for 2 more topics.
5. Optional: `npm run test:db` on a database whose name contains "test" runs `tests/integration/brief.test.ts`.

## Not verified (needs your environment)
Real MongoDB writes (the store was only checked against an in-memory twin; the integration test was never run), real pages and SERP, Azure strict-schema behaviour for `BriefOutput`, Inngest v4 behaviour of the new function, the pages in a real browser, deployment.
