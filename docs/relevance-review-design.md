# Relevance review: design

Status: built as Patch 07. Verified by typecheck and unit tests in a copy of the repo rebuilt from the code dumps; NOT yet run against the live database.

## 1. Purpose

Engine 1 ranks topics with a model rating (Luna, relevance 1 to 5) and a scoring formula. Before anyone tunes weights, deny terms or heavy domains, a human must answer one question with evidence: **is the shortlist actually relevant to a NAFROK reader?** The acceptance target (status doc, M6) is at least 70% relevant.

This module turns that from a one-off eyeball count into a repeatable, stored, auditable measurement.

## 2. Principles

1. **Separate from the editorial decision.** "Relevant" is not "approved". A relevant topic can be deferred (bad timing) and an approved one can be borderline. Reusing approve/reject would destroy the signal that tells us whether Luna's rating can be trusted. M7's approve/reject/defer stays its own thing.
2. **Blind.** The reviewer never sees Luna's relevance or the score. Seeing "5 of 5" anchors the judgement.
3. **Nothing in the pipeline changes.** No change to `topics`, statuses, scoring or Phase A. One new collection, read-only access to everything else.
4. **Humans decide, code reports.** The report never edits a setting. Tuning stays a human step.
5. **Honest about small samples.** No percentage is stated below 8 judged rows, and the report shows a 95% interval.
6. **Constant effort.** The reviewer judges the whole shortlist (at most about 15 rows a week) plus two fixed-size samples. Effort does not grow with volume.
7. **Safe to repeat.** Re-importing the same file changes nothing.

## 3. What is reviewed (strata)

| Stratum | Rows | Question it answers |
|---|---|---|
| `shortlist` | every shortlisted topic | Precision: is what we show you relevant? (the 70% metric) |
| `low_relevance_sample` | 5 topics Luna rated below 3 | Is Luna's low rating wrong? Are good topics being thrown away? |
| `missed_cut_sample` | 5 measured, shortlistable topics that did not make the shortlist | Is ranking, or the 2-per-seed cap, dropping good topics? |

Samples are chosen by a hash of `runKey:topicId`, so the same run always gives the same sample and a re-export shows the same rows. Sample sizes are options (`--low`, `--missed`).

## 4. Data model: collection `topicReviews`

One document per (topic, reviewer). `_id = rev_<topicId>__<reviewer>`.

| Field | Meaning |
|---|---|
| `siteId`, `topicId`, `runId`, `runKey` | where it belongs |
| `reviewer` | slug, default `owner`; more reviewers can be added later without a schema change |
| `verdict` | `relevant`, `not_relevant`, `unsure` |
| `reason` | only for `not_relevant`: `off_topic`, `wrong_audience`, `too_generic`, `too_competitive`, `duplicate_theme`, `other` |
| `note` | free text, max 500 characters |
| `stratum` | which group the row came from |
| `snapshot` | keyword, Luna relevance, intent, score, measured?, cluster, source types, topic status, config versions, taken when the review was FIRST imported and never rewritten |
| `changes` | earlier judgements, oldest first, appended only when something actually changed |
| `reviewedAt`, `updatedAt` | first import time, last change time |

Indexes (applied by `npm run db:init`): unique `(siteId, topicId, reviewer)` and `(siteId, runId, stratum)`.

Limitation: the snapshot is taken when you IMPORT, not when you export. If you re-run or re-score a run between export and import, the snapshot reflects the topic as it is at import time.

## 5. Workflow

```
npm run review:export -- --run=weekly-2026-W46     -> reviews/weekly-2026-W46.csv (blind)
   (fill verdict / reason / note in Excel or Sheets, save as CSV)
npm run review:import -- --file=reviews/weekly-2026-W46.csv [--dry]
npm run review:report                              (all runs, or --run=<runKey>)
```

CSV columns: `topic_id, sample, keyword, angle, intent, top_domains, verdict, reason, note`. Fill only the last three. Verdict accepts yes / no / unsure (also relevant, not_relevant, y, n, u, maybe, ?).

Export pre-fills any earlier judgement, so a half-finished review can be resumed. Web-derived text is neutralised against spreadsheet formulas (`=`, `+`, `-`, `@` get a leading apostrophe). The file is written with a UTF-8 BOM so Excel reads it correctly.

## 6. Validation (import)

Row by row, strict, with line numbers. A bad row is listed and skipped; good rows are still saved; the exit code is 1 if any row was bad. Checked: required columns present, valid topic id, topic exists for this site, no duplicate topic in the file, verdict value, sample value, reason value (and only with `not_relevant`), note length, unterminated quotes. An empty verdict means "not judged yet" and is not an error. `--dry` validates without writing.

## 7. The report

- **Shortlist relevance:** relevant / (relevant + not relevant), with the counts, a 95% Wilson interval and the target. `unsure` is shown but not counted.
- **Result states:** `NOT ENOUGH DATA` (fewer than 8 judged shortlist rows), `MEETS the target`, `BELOW the target`.
- **Breakdowns of the shortlist:** by Luna rating, by intent, by source type (a topic counts under each of its types), and the reasons for every not-relevant row.
- **What the shortlist leaves out:** relevant share in each sample.

How to read it:
- Below target, mostly `off_topic` at Luna rating 5: the labelling prompt or service terms need work.
- Below target, mostly `too_generic` or `too_competitive`: seeds, heavy-domain list or competition weight.
- Low-relevance sample has many relevant rows: Luna is rating too harshly.
- Missed-cut sample is as relevant as the shortlist: the 2-per-seed cap or the ranking is dropping good topics.

Recommended gate before tuning weights: at least 20 judged shortlist rows across at least 2 runs. This is a recommendation, not enforced by code.

## 8. Scale and robustness

- Reviewer effort is bounded by the shortlist size plus two fixed samples.
- The import is a single read plus one unordered bulk write; replace-by-`_id` makes it idempotent and safe under retry.
- A topic repeated inside one file or call: the last judgement wins.
- Reviews outlive reruns: `runKey`, `runId` and the snapshot are stored, so a later run, re-score or config change cannot rewrite what was judged.
- Multiple reviewers: separate documents, no schema change. The report can filter with `--reviewer`.
- M7: the dashboard page calls the same repository (`MongoReviewStore`) and engine functions. Nothing here is throwaway.

## 9. Code map (plain TypeScript where the repo rules require it)

| Path | Role |
|---|---|
| `src/schemas/topic-review.ts` | Zod schema and types |
| `src/engines/research/review/` | `sample.ts`, `csv.ts`, `merge.ts`, `metrics.ts`, `types.ts` (no DB, no vendor SDK) |
| `src/lib/db/review.repo.ts` | the only code that writes `topicReviews` |
| `src/lib/db/collections.ts`, `indexes.ts` | register the collection and indexes |
| `scripts/review-export.mts`, `review-import.mts`, `review-report.mts` | the three commands |
| `tests/unit/review.test.ts`, `tests/helpers/memory-review-store.ts` | 18 tests and the in-memory twin |

## 10. Not built (on purpose)

- A UI. M7 adds it on top of the same repository.
- Automatic tuning of weights or terms. The model never decides, and neither does this report.
- Cross-reviewer agreement statistics. Add when there is a second reviewer.
