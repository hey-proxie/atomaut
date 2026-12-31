---
"atomaut": patch
---

`check:changed` no longer runs out of memory while it chooses the tests of a broad change, and `budget run` never books it under 5 GiB, so it is not stopped for a history of small runs.
