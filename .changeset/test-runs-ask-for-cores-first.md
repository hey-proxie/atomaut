---
"atomaut": patch
---

A whole test run started outside `atomaut budget run` (`check:changed`, `suite-slots.ts suite` and `run`, an `rstest run` that names no test file) now starts itself again under one, so it no longer holds a suite slot on one core while other cores are free. A run that waits for a slot books its cores back before it takes the slot, not after, so it never holds a slot while it waits for cores.
