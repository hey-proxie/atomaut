---
"atomaut": patch
---

`node scripts/trials/merge-batch.ts shadow` (run from a clone) replays the pull requests the board has stored through two queues, one testing each change alone and one testing up to three together, and prints how they compare. It is a projection and only reads. There is still no live batching: nothing else behaves differently.
