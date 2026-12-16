---
"agent-org": patch
---

The board decides A11-282's After-merge check itself, from readings it keeps: an hour with a run live in every minute, the board's 1-hour event-loop p99 under 100 ms, and every sidebar page's reads under 200 ms at p99. An open check of that id is taken on by the board and closed passed or failed with the readings; after 7 days with nothing decided it goes to a verifier run. `Observe: loop-hour` (`Pass: present`, a `Window:` of 1h or more) watches the same on any check, and `agent-org ticket:checks <KEY>` prints how a ticket's checks stand, without the board key.
