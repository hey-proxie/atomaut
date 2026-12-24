---
"atomaut": patch
---

In atomaut's own tests, a new unit test file starts no program and a new `*.e2e.test.ts` at most 50. Files that started more when the rule came in keep their number in `spawn-limits.baseline.json`, which only shrinks.
