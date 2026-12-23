---
"atomaut": patch
---

The test that `stop()` leaves no process behind starts its late writer from `herdr`, which every pass asks on every host. It waited for a `systemctl` call, which the board makes on each pass only on Linux. No product code changes.
