# Decision log (Engine 1 stage)

Status: **decided** (made in this scaffold), **recommended** (my call, you confirm), **open** (needs your input or a measurement).

| # | Decision | Status | Detail |
|---|---|---|---|
| D0 | Pin TypeScript 6.0.3, not 7.x | decided | `typescript-eslint` 8.72.1 supports `>=4.8.4 <6.1.0`. npm `latest` is 7.0.2, which would break linting. Revisit when typescript-eslint adds 7 support |
| D0b | Node 22.12+ (tested on 22.22.2) | decided | Vitest 5.1 needs `^22.12 \|\| ^24 \|\| >=26`. Moving to Node 24 LTS is a one-line change in `.nvmrc`; untested here |
| D1 | `openai` SDK on Azure v1 endpoint | recommended | Installed. `npm run smoke:azure` tests plain, json_object and strict json_schema on both deployments. Switch to Vercel AI SDK only if strict schema fails |
| D2 | Own suffix stripper, no `stemmer` package | recommended | Registry boundary tests (0.79 vs 0.80) must not change under a dependency update |
| D3 | Runtime flags and caps in MongoDB, content in JSON | decided | File 03 put `engine1.paused` and caps in config files; a pause switch that needs a deploy is not a pause switch |
| D4 | `screenings` collection | decided | Keeps `topics` free of duplicate candidates so the unique normKey index works |
| D5 | `runKey` unique per site | decided | Reruns of the same week cannot create a second run |
| D6 | New status `label_failed` | decided | Step A6 needs it; not in the B4 status list |
| D7 | Engine starts paused, caps unset = zero | decided | Fail closed until you set a cap |
| D8 | Atlas network access: `0.0.0.0/0` + dedicated least-privilege user + 24+ char random password | recommended | Vercel egress IPs are not stable on free plans; M0 clusters have no private networking. Revisit before production |
| D9 | SERP provider | open | Read the vendor's pricing page; record quota and hourly cap |
| D10 | Spend cap number | open | Set after first measured runs. Your earlier guess was $2 to $5/month, unmeasured |
| D11 | Seeds, competitors, feeds, exclusions | open | Starter content only. Part G of file 03 |
| D12 | Commercial use: Azure for Students, Vercel Hobby | open | Fine for building. Neither covers production for a business |

## Deviations from file 02/03 (so the docs can be updated)
- Collections: add `screenings`. Remove `workflowJobs` from Engine 1 scope (Inngest state plus `researchRuns` is enough until Engine 2).
- Folder layout: `src/` root, `tools/` promoted out of `lib/`, `lib/validation` replaced by `src/schemas`, `config/` split per engine.
- Env: `MONTHLY_SPEND_CAP_USD` and `WEEKLY_SERP_CALL_CAP` only seed the database on first `db:init`.
- `stemmer` removed from the package list.
