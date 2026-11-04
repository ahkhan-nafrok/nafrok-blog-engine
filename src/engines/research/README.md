# Engine 1: Research and Topic Brief

Turns seeds and free data sources into a ranked shortlist, waits for human approval, then produces a Topic Packet.
Design: `docs/03-engine-1-research-setup-and-build.md` (Part B). This folder is plain TypeScript: no Next.js, no Inngest,
no vendor SDK, no raw MongoDB driver (enforced by ESLint). `src/inngest/functions/*` wraps these modules.

## Layout

| Folder          | Holds                                                                                                                                                                                      | Milestone | Model?                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | -------------------------- |
| `phase-a/`      | One pure function per step A1..A9 (`load-config`, `collect`, `dedupe`, `registry-check`, `rule-filters`, `label`, `evidence`, `score-rank`, `shortlist`) plus `run.ts` that sequences them | M5, M6    | no (A6 calls `labelling/`) |
| `labelling/`    | Luna labelling: Zod output schema, batch builder, response validator                                                                                                                       | M6        | Luna                       |
| `scoring/`      | Factor functions and `score.ts`; returns value, breakdown and reasons                                                                                                                      | M6        | no                         |
| `phase-b/`      | SERP heading reader, brief builder, packet assembly                                                                                                                                        | M8        | Luna, Terra only if needed |
| `quality-gate/` | One file per check Q1..Q12 plus `run-gate.ts`; each returns `{id, pass, reason}`                                                                                                           | M8        | no                         |
| `prompts/`      | Versioned prompt text, one file per prompt (`label.v1.ts`, `brief.v1.ts`), static prefix first                                                                                             | M6, M8    | n/a                        |

## Rules for code in this folder

1. Code before models: filters, dedupe, registry and scoring never call a model.
2. A model never decides whether the workflow advances, and never supplies a number.
3. Fetched text is untrusted: strip HTML, cap length, wrap in delimiters (B14).
4. Every function takes its dependencies as arguments (config, repositories, `ModelClient`, `SearchAdapter`) so tests use fakes.
5. Every step returns counts for the run summary (B15), including how many each rule removed.
6. No import from another engine. The Topic Packet is the only handoff.
