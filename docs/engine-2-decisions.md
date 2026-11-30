# Engine 2 (writing): decisions register

Started 2026-11-25. Source of truth for what changed against `04-engine-2-writing-build.md` (v0.2). Newest at the bottom.

## Settled (owner, 2026-11-24)
| # | Decision |
|---|---|
| D1 | Terra for outline and drafting; Luna unused in Engine 2 |
| D2 | Manual "Write article" button; no automatic writing |
| D4/D5 | Article ends `drafted` or `held`; topic moves `queued -> written` when the article is saved |
| D7 | Indian English with British spellings; currency in rupees (₹) |
| D8 | Length by search intent, a standard SEO range (informational 1,300 to 1,900 words, commercial 1,200 to 1,700, transactional 900 to 1,300); the Write screen can override per article (short, standard, long) |
| D9/D11 | NAFROK is the brand, publisher and author; named at most twice in the body plus one closing call to action |
| D10 | Monthly spend cap raised from $2 to $5 before real writing (`npm run settings:set -- monthlySpendCapUsd=5`) |

## Changes against file 04 (reasons)
1. **Chunked drafting, not one call per section.** The outline groups sections into draft units of about 400 to 500 words (`unit` on each section); one model call per unit. Fewer calls means less repeated prefix and less pressure on the 65k TPM limit.
2. **Engine 2 has its own model client and config** (`config/engine-2/limits.json`, wired in `src/lib/writer-deps.ts`). `createModelClient()` reads Engine 1's `limits.json`, so reusing it would let Engine 1 tuning change Engine 2 behaviour. Shared: usage log, monthly spend cap, `AzureModelClient`, transport.
3. **Optional `reasoningEffort` on `ModelCall` in `lib/ai`** (additive, default unchanged). Measured first with one real call in Phase 3.
4. **The admin editor is part of Engine 2** (file 04 said Engine 4). Built after the writing pipeline is proven (Phase 8+). Engine 4 will reuse its revisions.
5. **Resume instead of restart.** Finished draft units are stored on the article while it is `writing`; "Try again" (`failed -> requested`) keeps them, so a failure at unit 3 does not pay for units 1 and 2 again.
6. **Revision ids use the prefix `arv_`** (not `rev_`): `rev_` is already used by topic reviews, and a pasted id should say what it is.
7. **ESLint boundary 4** for the writer, and Engine 1's boundary extended to forbid Engine 2 code and storage. A text-based test (`tests/unit/writer-boundary.test.ts`) backs it up.

## Parked Engine 1 findings (not Engine 2 work; bug-fix patches only)
- The Topics page labels the competition proxy "Competition (proxy)", but the value is `1 - heavy/top`, so 100% means "no heavy domains", not "most competitive". Rename the label and extend `heavy-domains.json` after looking at real SERPs.
- `selectShortlist` can fill spare slots with unmeasured topics, and `assemblePacket` writes `competitionProxy` only when measured, while `TopicPacket` requires it. Confirm with a real unmeasured topic whether approving one fails gate Q1.

## Phase 3: outline (done)
- One model call plans the article (a second only if code rejects the first). The model proposes headings, purposes, covered scope ids and rough word targets; CODE forces kinds (intro/body/cta), assigns section ids and draft units, rescales words to the intent's target, and validates coverage, section count, word ranges, unit sizes and generic headings.
- Packet text reaches the model through `brief.ts` in three blocks: `trusted` (numbers), `author` (the insight), `untrusted` (everything from the web, cleaned, injection-looking items dropped). The model points at scope items by id (m1..) and never writes URLs.
- Engine 2 has its own model client wiring (`src/lib/writer-model.ts`): its own limits, price and budget; Terra serves both roles.
- `reasoningEffort` per stage lives in limits.json (v2): outline medium, draft low. Tune after `npm run outline:try` shows real reasoning use.
- Outline prompt v1 is stored as `writerOutlinePrompt` in a revision's rule versions (wired in Phase 4/6).

## Phase 4: chunked drafting (done)
- One model call per UNIT (a few consecutive sections, about 450 words). The caller saves each unit before asking for the next, so a crash or retry never pays twice.
- The model writes section BODIES only; code adds headings, so they always match the outline. The model never writes a URL: it writes the token `{{CTA}}` once in the closing section and code turns it into the real link from the packet.
- Per-unit checks in code (`draft/validate.ts`): section ids and order, word band per section and per unit (rules.json `draft`, v2), no H1/H2 or links in bodies, banned phrases, brand-mention allowance (counted across earlier units), `[VERIFY]` markers match `claimsToVerify`, fact ids mapped to numbers. Repairs that need no model: repeated heading line, unknown fact ids.
- One redo on failed checks or invalid JSON, one redo after a cut-off answer (asks for a tighter version). Budget, rate-limit and provider errors propagate to the workflow.
- Every call: identical system prefix (rules + full writing pack) for caching; then continuity (earlier one-line summaries + last 60 words), then this unit's scope and facts.
- Draft prompt v1 is stored as `writerDraftPrompt` in a revision's rule versions (Phase 6). The rules in Phase 5 (C1 to C11) still check the whole article: per-unit checks are early, cheap guards, not the final gate.
