---
"atomaut": patch
---

A ticket whose pull request has just merged no longer shows as needing a person while the board reads what the pull request declared: it is Waiting, off the Needs-you lane, `needs_attention` and `check_in`. A read that is refused, or not done 10 minutes after the merge, does reach the lane, with the reason and the age counted from the merge (HEY-408).
