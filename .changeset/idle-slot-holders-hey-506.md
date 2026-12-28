---
"atomaut": patch
---

A test run that holds a suite slot and uses next to no CPU for 3 minutes is now ended, so two hung runs no longer stop every other test run for an hour. A waiting run names each holder's ticket and command and says when the holder is its own run, and the board sends the suite slots as `atomaut_suite_slot*` figures and logs each idle end at `level=error`. A run inside `atomaut budget run` that waits for a slot no longer keeps its cores booked: they are given back for the wait and booked again before it goes on (HEY-506).
