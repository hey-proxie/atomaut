---
"atomaut": patch
---

`ticket:capture` refuses to run inside a different atomaut checkout from the one it runs from, and says which checkout it captured. The worker brief now builds and captures from the worker's worktree, not with the installed `atomaut` (HEY-349).
