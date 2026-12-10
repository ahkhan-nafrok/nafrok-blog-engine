# engines/seo (Engine 3: SEO and discovery)

Design: `05-engine-3-seo-build-v3.md`. Engine 3 READS articles, revisions and Topic Packets and writes only its own
`seo*` collections. It never changes an article, and imports nothing from Engine 1 or Engine 2.

Built so far (E3-0, E3-1, E3-2):
- `contract.ts` the only statement of what is expected from upstream records
- `ports.ts` read-only source (`src/lib/db/seo-source.ts`)
- `gate.ts` which article revision may be processed, or why not
- `analyse/` code-only analysis and reports
- `assemble/` model-draft + analysis -> one SEO packet: checks S1-S11, JSON-LD from templates, overrides, publish blockers
- `slugs.ts` slug reservation (`src/lib/db/seo-slugs.ts` is the MongoDB side); slugs are never auto-suffixed

Config: `config/engine-3/`. Commands: `npm run seo:config`, `npm run seo:db-init`, `npm run seo:analyse`, `npm run seo:preview` (stand-in draft, no model).
