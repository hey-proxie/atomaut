---
"atomaut": minor
---

A wide `budget` request is no longer held off for ever by smaller ones (HEY-306). `budget run` and `budget acquire` take `--min-jobs=<n>`; an ask that names `--jobs` and has waited 3 minutes may start on half of them; cores that come free are then kept for the oldest ask that still does not fit. `atomaut budget` lists the asks that wait, and the card of a run says what its command waits for.
