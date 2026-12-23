---
"atomaut": patch
---

An hourly unit now keeps Node's compile cache within its limit, and `board_status` and Grafana show what is left of it (HEY-320). What was there before the first run waits for `atomaut prune-compile-cache --allow-clearing`.
