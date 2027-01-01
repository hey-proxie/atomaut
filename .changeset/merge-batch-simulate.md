---
"atomaut": patch
---

`node scripts/trials/merge-batch.ts simulate` (run from a clone) prints how a merge queue that tests up to three changes together would decide on named cases: a bad change, two that fail only together, a moved base, a restart, a failing runner, a stale approval and a stack. It is a simulation: it reads and writes nothing, the board never starts it, and nothing else behaves differently.
