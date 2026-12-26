---
"atomaut": patch
---

The hook that judges a worker's commands no longer looks back over a whole pipeline for each of its commands: a pipeline of 6,000 commands is judged in under 0.1 s instead of 1.6 s, with the same verdict.
