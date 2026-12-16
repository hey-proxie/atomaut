---
"agent-org": patch
---

`agent-org doctor` now shows the instance's last hour in two rows, with no board key: `event loop`, the worst one-minute request-thread p99 among minutes with a run live (fails at 100 ms), and `page reads`, the slowest route's p99 (fails at 200 ms). The instance writes each minute to `loop-minutes.jsonl` in its state folder, so the hour outlasts a restart. An hour with no run live shows a `live-run hour` warning instead, so an After-merge check over these rows never passes on nothing. A `doctor` window now passes only on a doctor read begun after the window ended, and cites what the row said; a slow minute from before the window began does not fail it.
