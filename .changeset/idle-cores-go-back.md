---
"atomaut": patch
---

A `budget run` command that named no `--jobs` now gives back the cores it does not use after 3 minutes, and grows again when it gets busy. `atomaut budget` says which lease gave cores back, and which lease that named `--jobs` is mostly idle.
