---
"agent-org": patch
---

A workflow run still going when its pull request merges, or begun since the last read, is now counted in the ticket's CI total (HEY-201). Once every pull request of a finished run has merged or closed, the sweep reads the ticket's CI once more at once, then only while a run is not completed, for at most a day. No budget step is taken after the pull requests close.
