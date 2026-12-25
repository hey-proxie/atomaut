---
"atomaut": patch
---

A pull request the board holds for its re-review is reviewed again although a required check waits for the hold to go (HEY-391). When `hold:board` is the only hold and every check that is not green waits for it, the sweeps and `review` start the reviewer, and a `deliberateRefusals` that had failed for the hold is rerun once after the approval.
