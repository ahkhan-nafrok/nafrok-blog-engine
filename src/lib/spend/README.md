# lib/spend (milestone M2)

Reads `usageLogs`, compares to `RuntimeSettings.monthlySpendCapUsd`. Rules: cap `null` means ZERO (fail closed);
80% blocks new batches; 100% blocks every call. Checked before every model call. SERP call counters live here too.
