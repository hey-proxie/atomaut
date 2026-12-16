---
"agent-org": patch
---

The board now sees the host's memory. `board_status` has a `Memory:` line with swap and the run that uses most, and the watchdog logs it at or past 85% used. At or past 85% the board starts no new run until less than 80% is used, lists one `host-memory` item in `needs_attention` that names the largest run, and, when that run is a running ticket run, types one line into its terminal telling it to stop or shrink its heavy command. The idle fill queues nothing meanwhile. Reviewers are not held and no run is stopped. Linux with a user systemd bus only.
