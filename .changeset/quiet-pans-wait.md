---
"agent-org": patch
---

The Bash hook refuses a worker's command that pauses 10 seconds or more (`sleep`) and reads CI or the pull request's state in the same line, such as `sleep 45; gh run list` or `sleep 20; gh pr view 7 --json mergeable`: the board watches both and wakes the run. A short retry, a pause with no read and `gh run view --log-failed` are not refused. The worker brief says so (HEY-46).
