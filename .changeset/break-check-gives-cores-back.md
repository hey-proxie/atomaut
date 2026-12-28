---
"atomaut": patch
---

A break check gives cores back between copies when a round on an open pull request waits for CPU, or a command has waited a minute. `budget run --elastic` now takes `--min-jobs`, the fewest jobs the lease gives back down to; a `budget run` around a break check that names `--min-jobs` is made elastic. `atomaut budget` says which lease gives back, how many cores and who waits.
