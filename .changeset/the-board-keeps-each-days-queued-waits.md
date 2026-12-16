---
"agent-org": patch
---

The board keeps a daily record of its queued runs' waits (`wait-days.json` in its tickets directory), and `agent-org doctor` shows the last 7 days of it: each day's longest wait, and whether any run waited more than 2 hours on a merged pull request's files.
