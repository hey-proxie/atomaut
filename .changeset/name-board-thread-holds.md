---
"atomaut": minor
---

The board names what holds its own thread for more than a second: one journal line with the length and the call, at most one a minute. `check_in` says how many such holds the last hour had and the longest, `/api/health` carries them as `figures.loopHolds`, and a host with `tickets.monitoring.metrics` sends `atomaut_loop_holds_last_hour` and `atomaut_loop_hold_longest_ms_last_hour`.
