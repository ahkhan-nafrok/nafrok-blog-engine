# lib/ratelimit (milestone M2)

Backoff with jitter honouring `Retry-After` (max attempts from `limits.json`), per-domain fetch throttle (1 req/s), run budget counter.

IMPORTANT: the 10 second gap between model calls must be an Inngest `step.sleep`, not a `setTimeout` inside a step.
A sleeping step counts against the host function time limit; `step.sleep` does not.
