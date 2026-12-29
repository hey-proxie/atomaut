---
"atomaut": patch
---

A command under `budget run` that names no cores is now booked the most cores it was seen to use in its last 5 runs plus one, not all that is free. It is told the same number of workers and booked the same memory as before, and its lease grows when it is busy. `atomaut budget` says what was booked and why, and Grafana shows booked and used cores by command (HEY-581).
