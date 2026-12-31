---
"atomaut": patch
---

`check:changed` runs its typecheck after its lint instead of beside it, and `budget run` books it no less than 4.5 GiB instead of 5 GiB, so a check holds less of the memory other runs wait for. A run with a cold cache takes a little longer.
