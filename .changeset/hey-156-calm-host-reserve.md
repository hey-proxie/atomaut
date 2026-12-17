---
"agent-org": patch
---

A calm host keeps a reserve for short work, and a held review borrows idle cores (HEY-156). No lease, however greedy its `agent-org budget run`, takes the last 2 cores and 2 GB of a calm host (a quarter of the cores and a tenth of the memory on a small host), and no worker, round, talk, publish or new-ticket start takes them either, so a reading can no longer hold a one-core review for its whole run. A reviewer or planning run uses the reserve and, on a calm host, borrows the cores the 1-minute load leaves idle and the memory still available, though a lease holds them. `agent-org budget` says what is kept (`calm: all that is free but 2 cores and 2.0 GB kept for short work (13 of 16 cores, 22.0 GB)`), an explicit ask past the cap is refused with a reason that names the reserve, and `board_status` adds a `tokens:` part to its `Pressure:` line that names the leases that hold the tokens.
