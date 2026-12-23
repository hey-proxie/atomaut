---
"atomaut": patch
---

A pull request with more than 100 check results is reviewed again: the board reads every page of a head's check list, for open pull requests and for the default branch, so a `gate` on the second page is seen. A list that still cannot be read whole, or a green pull request of a finished run with no reviewer for 30 minutes, is listed in `needs_attention` with the reason. `pr` shows a `review gate:` line, and `review`'s refusal names the same reason.
