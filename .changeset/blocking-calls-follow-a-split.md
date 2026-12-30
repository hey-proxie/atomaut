---
"atomaut": patch
---

The check of synchronous calls lets a module that is split keep its calls: they may move between `x.ts` and its own folder `x/`, as long as the two together make no more.
