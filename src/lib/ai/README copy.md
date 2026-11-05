# lib/ai

The only place that talks to a model vendor. Engines call `client.call({ stage, role, system, input, schema, ceiling })` and get validated output or a `ModelError`.

Order per call: size check, run budget, monthly spend cap, minimum gap, provider call (bounded retries on 429/5xx/network, honours Retry-After), JSON and Zod validation, usage log row.

- `client.ts` AzureModelClient (all policy lives here)
- `azure-transport.ts` `openai` SDK on the Azure v1 endpoint; strict json_schema first, falls back to json_object per deployment
- `fake-transport.ts` scripted transport for tests (no network, no cost)
- `factory.ts` `createModelClient()`: call it at the start of every Inngest step that needs a model

Roles (`light`, `writer`) map to deployment names from env. Invalid output is never retried here; the caller decides (file 03, B8).
