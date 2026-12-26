---
"atomaut": minor
---

The live runs together hold the cores they use, not one core each, so work that waited for CPU is given more of it. A `budget run` whose command has at least 3 measured peaks is booked at the worst of them with 20% over, also when it named more memory; its memory cap still follows what it named. `board_status` and `budget` say how many cores the runs hold, and `node scripts/host-use.ts` prints what a host's leases and runs hold beside what it uses.
