# tools/registry: Topic Registry (milestone M3, write tests FIRST)

Pure code, no model. Rules R1..R10 from `docs/01-...` section 6.5; recipe in `docs/03-...` B7.

- `normalize.ts`: lowercase, strip punctuation, collapse spaces, drop stopwords (from `thresholds.json`), strip simple suffixes
  with OUR OWN small function (no `stemmer` package: behaviour must not change under a dependency update), sort tokens, join = `normKey`.
- `similarity.ts`: token-set Jaccard.
- `check.ts`: `checkCandidate(candidate, existingTopics, thresholds, now)` returns `RegistryResult` (`src/schemas/screening.ts`).
  Nothing else. It receives data as arguments; the caller (a `src/lib/db` repository) fetches it.
- Tests in `tests/unit/registry/`: exact duplicate, reordered words, plural vs singular, 0.79 vs 0.80 boundary,
  rejected within 90 days, deferred resurfacing, in-flight topic, unrelated topic.
