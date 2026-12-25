---
"atomaut": patch
---

`check_in`, `board_status` and `doctor` say how much of Codex's limits is used, when they reset, and when the last 12 hours' pace runs one out. `tickets.providers.reviewer.fallbackEngine` and `fallbackModel` now reach the reviewer plugin: until now the host file's values were dropped, so neither setting did anything.
