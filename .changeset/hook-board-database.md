---
"atomaut": patch
---

The ticket hook refuses a run's write to the board's database, `<stateDir>/tickets/board.db`, by its path; reading it with `sqlite3 -readonly` stays allowed.
