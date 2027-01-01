---
"atomaut": patch
---

`atomaut break-check` says which tests were skipped with no fault beside a `NOT CAUGHT`, so it is not read as a missing test. A command whose tests are all skipped now exits 3 for `node --test` and rstest, as it did for unittest.
