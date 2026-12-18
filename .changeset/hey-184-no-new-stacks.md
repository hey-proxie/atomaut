---
"agent-org": minor
---

A ticket run's pull request is based on the repository's default branch (HEY-184). GitHub refuses to auto-merge a pull request stacked on another's branch, so `pr:open` and the worker's hook now refuse a `--base` that is not the default branch on a pull request create or edit, and every `gh stack` command (the link one too), and say to rebase onto the default branch or to wait on the pull request the work needs. The board starts no new stack: a run whose blocker, overlapping run or earlier plan step has an open pull request waits for it to merge. A run already recorded as stacked keeps its stack until it drains.
