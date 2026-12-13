# engines/seo (Engine 3: SEO and discovery)

Design: `05-engine-3-seo-build-v3.md`. Engine 3 READS articles, revisions and Topic Packets and writes only its own
`seo*` collections. It never changes an article, and imports nothing from Engine 1 or Engine 2.

Built so far (E3-0 to E3-5):
- `contract.ts` the only statement of what is expected from upstream records
- `ports.ts` read-only source (`src/lib/db/seo-source.ts`)
- `gate.ts` which article revision may be processed, or why not
- `analyse/` code-only analysis and reports
- `assemble/` model-draft + analysis -> one SEO packet: checks S1-S11, JSON-LD from templates, overrides, publish blockers
- `run.ts` the pipeline for one article (gate, attempts, check, save); `state.ts` who may claim an article; `sweep.ts` hourly safety net; `hash.ts` input hash; `draft/standin.ts` stand-in and not-connected drafters (the real model arrives in E3-4)
- `edit.ts` saves your SEO overrides with no model (new immutable packet, source "human"); screens live in `src/app/(admin)/seo/`
- `slugs.ts` slug reservation (`src/lib/db/seo-slugs.ts` is the MongoDB side); slugs are never auto-suffixed

Config: `config/engine-3/`. Commands: `npm run seo:config`, `npm run seo:db-init`, `npm run seo:analyse`, `npm run seo:preview` (stand-in draft, no model), `npm run seo:prepare -- art_<id> --standin` (real database, stand-in drafter, writes only seo* collections).
