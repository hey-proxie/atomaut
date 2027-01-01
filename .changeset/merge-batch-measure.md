---
"atomaut": patch
---

`node scripts/trials/merge-batch.ts measure` (run from a clone) prints what the merge queue costs today: how long approved pull requests waited, and the runner minutes of the newest merge groups. It only reads, the board never starts it, and nothing else behaves differently.
