---
"atomaut": patch
---

A plan step stacked on the open step below it is no longer told to open its pull request with `gh pr create`. It waits for that pull request to merge and then opens its own with `pr:open` (HEY-567).
