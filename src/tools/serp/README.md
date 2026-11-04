# tools/serp (milestone M4)

`types.ts` is the contract (`SearchAdapter`, `SerpResponse`). One file per provider (`serpapi.ts`, ...) implements it and nothing
outside this folder knows the provider. Choose the provider only after reading its own pricing page (record quota and hourly cap in the Stage Log).
Save the first real response to `tests/fixtures/serp/` and test the adapter against it. `fake.ts` replays fixtures for tests.
