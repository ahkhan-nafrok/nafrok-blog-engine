# Engine 2: Writing

Turns ONE queued Topic Packet into ONE article draft (Markdown) in NAFROK's voice. Nothing else: no SEO fields, no audit,
no publishing. Model: gpt-6.1-terra. Design: `04-engine-2-writing-build.md` (stage file) and `docs/engine-2-decisions.md`.

## The rule that matters
Engine 2 meets Engine 1 only through **saved records**: the `topicPackets` collection (read-only) and ONE write to `topics`
(`queued -> written`). It imports nothing from `src/engines/research`, and Engine 1 imports nothing from here.
Enforced twice: ESLint boundary 4 (`eslint.config.mjs`) and `tests/unit/writer-boundary.test.ts`.

## Layout (grows by phase)
| Path | What | Phase |
|---|---|---|
| `contract.ts` | Everything Engine 2 expects from a packet (`parseCta`, `packetProblems`). The one file to read if Engine 1 changes | 1 |
| `ports.ts` | Storage interfaces: `PacketSource`, `ArticleStore` | 1 |
| `../../schemas/writer/` | `ArticleDoc`, `ArticleRevisionDoc`, `Outline` (Zod, imported by direct path) | 1 |
| `../../lib/db/articles.repo.ts`, `packet-source.ts` | Mongo implementations of the ports | 1 |
| `config/engine-2/` | `limits.json`, `pack.json`, `rules.json` | 2 |
| `outline/`, `prompts/` | Outline call and prompt text | 3 |
| `draft/` | Chunked drafting (about 400 to 500 words per call) | 4 |
| `checks/` | Post-checks C1 to C11 and the revision builder (`buildRevision`: assemble, check, decide drafted or held). Pure code | 5 |
| `run.ts`, `failure.ts` | The pipeline for one article: start, outline, unit-N, finish (checks and save). Known failures are recorded on the article; unknown errors are rethrown for Inngest to retry | 6 |

## Rules for code in this folder
- Plain TypeScript. No `next`, `inngest`, `mongodb` values or vendor SDKs. Models through the client passed in; storage through ports.
- Every state change is conditional on the status the caller expects (`"applied" | "stale"`), never a blind write.
- Small pure helpers needed from Engine 1 (text, numbers) are COPIED here, not imported.
- Step results must be plain JSON (no Dates). Reload the packet from the database inside each step.
- Prompts are versioned text files; a prompt change bumps its version, which is stored on every revision.

