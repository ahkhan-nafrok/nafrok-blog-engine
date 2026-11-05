# lib/spend

`SpendMeter` reads `usageLogs` for the current UTC month and the cap from runtime settings (re-read on every check).
Unset cap = zero = blocked (fail closed). 80% blocks new batches (`canStartBatch`); 100%, or a call whose worst case would pass the cap, blocks every call (`checkCall`).
Prices come from `limits.json` `pricing` and are estimates until `pricing.verified` is true.
