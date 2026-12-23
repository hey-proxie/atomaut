---
"atomaut": minor
---

The board stops a check of a finished run's pull request that has run for more than ten minutes and more than three times its usual duration, says so on the run's card, and runs it again once. If it runs too long again at the same commit, the pull request's worker is asked, with how long each attempt ran and the end of the job's log, and the board makes no third attempt. The code host contract is 4.17 (`PullFeedback.running` and `cancelled`, `readUsualDurations`, `cancelRuns`, all optional): with an older code host plugin running checks are left alone, as before.
