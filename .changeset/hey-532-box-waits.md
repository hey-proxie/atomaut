---
"atomaut": minor
---

A run can wait for a number of free boxes (`{ "fleetBoxes": 1 }`) or for named ones (HEY-532). The board gives a woken run boxes it gives no other run for 10 minutes. It reads `boxes` from `fleet lease list --json`; until the client prints that, a box wait runs to its deadline and the card says why.
