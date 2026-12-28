---
"atomaut": patch
---

A plan step's pull request is checked against that step's own paths, as its reviewer judges it: a file of another step with no `Outside-Region:` line now holds the reviewer back and is named to the worker, and `pr:open` refuses it.
