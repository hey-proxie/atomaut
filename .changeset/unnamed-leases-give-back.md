---
"atomaut": minor
---

A command under `budget run` that named neither `--jobs` nor `--min-jobs` now gives cores back to an ask that has waited 60 seconds for them, down to an equal part among those who give and those who wait, so one long run no longer holds every other ticket off. Its memory stays booked and nothing is stopped. Pass `--jobs` to keep the cores you name. An ask that has waited 10 minutes for cores is told, on the card and in `atomaut budget`, which lease holds the most (HEY-655).
