---
"atomaut": patch
---

A required check that fails on a head the board has already answered is acted on: the failed jobs are rerun, then the worker is asked, up to 3 reruns for a head. A cancelled run no longer hides the failure of an older run that finishes after it, and a failure waits, for at most 45 minutes, while a newer run of its workflow is going.
