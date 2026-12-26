---
"atomaut": patch
---

A restart of the log collector is no longer counted as an error: the last line of the `journalctl` it reads says where in the journal it was, and is no lost record.
