---
"atomaut": patch
---

An old `no-start` restart by the watchdog no longer makes `needs_attention` list `not-starting` for a run that has only just become startable: the restart now counts only for 20 minutes, with or without a start on record.
