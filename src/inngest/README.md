# inngest

Thin wrappers only: load config, call a function from `src/engines/*`, save state to MongoDB. No business logic here.
Planned Engine 1 functions: `weekly-research` (cron + manual event, M5), `topic-brief` (event `topic/approved`, M8).
Rules: concurrency 1, idempotency key = `runKey`, never wait for a human inside a function, `ping.ts` is deleted at M5.
