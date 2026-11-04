# tools/feeds (milestone M4)

Implements `FeedReader` from `types.ts` (RSS and Atom via `fast-xml-parser`). Titles, links and dates only. Allowlist is `config/engine-1/feeds.json`.
Regulatory items need a primary source URL (`primary: true` feeds) or get the `needs_primary_source` flag.
