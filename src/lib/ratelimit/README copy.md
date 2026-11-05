# lib/ratelimit

Small pure helpers: `backoffDelayMs` (equal jitter), `parseRetryAfterMs`, `remainingGapMs`, and `Mutex` (concurrency 1 inside one process; Inngest concurrency 1 covers the rest).
The SERP side of limiting lives in `tools/serp/gateway.ts`.
