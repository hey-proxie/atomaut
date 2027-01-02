---
"atomaut": patch
---

`eval capture` now takes the commit a pull request's diff stands on (the merge base of its base and head) as the pre-work commit, so a branch that merged main is no longer captured too far back, and flags a case `merged-diff-redacted` when redaction broke the merged diff (HEY-712). Cases already captured are not changed.
