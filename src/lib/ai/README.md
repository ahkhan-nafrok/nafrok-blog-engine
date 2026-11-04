# lib/ai (milestone M2)

The ONLY place that imports a model SDK (ESLint enforced). Decision D1: `openai` SDK on the Azure v1 endpoint
(already installed). Run `npm run smoke:azure` first; if strict `json_schema` fails on both deployments, switch to the Vercel AI SDK
inside this folder only.

Planned files: `types.ts` (`ModelClient`, `ModelCall`), `azure-client.ts`, `fake-client.ts` (saved responses, zero cost),
`usage.ts` (writes `usageLogs`, computes cost from prices in config), `index.ts`.

Contract: `call({stage, model, system, input, schema, maxOutputTokens, runId?, topicId?})` returns validated output or a typed error
(`oversize`, `rate_limited`, `schema_invalid`, `provider_error`). Refuses oversized prompts before sending. Writes a usage log on every call.
