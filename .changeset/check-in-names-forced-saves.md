---
"atomaut": minor
---

When the board's host has I/O `full avg10` at 10% or more, `check_in` now prints a `Disk:` line under `Pressure:` naming the programs and runs whose threads wait for a forced save, and `GET /api/host` gives the same figures as `pressure.forcedSaves` (HEY-487).
