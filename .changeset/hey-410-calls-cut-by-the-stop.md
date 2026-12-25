---
"atomaut": patch
---

A call the board cuts off while it stops is no longer logged as a missing program or a failed read (HEY-410). Only `ENOENT` says `tailscale` is not on PATH; a call that a signal ended or that ran out of time has its own words. A stopping board's loops start no new outside call.
