---
"atomaut": patch
---

`plan-attach.ts` can load before `parked-plans.ts`. It stopped with "Cannot access 'ATTACH_FAILED' before initialization", which the board avoided only by the order of its imports.
