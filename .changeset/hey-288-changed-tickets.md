---
"atomaut": patch
---

The board reads the state of an unsettled ticket, and the description of a finished run's ticket, again only when Linear says it changed: one query every 2 minutes for the tickets updated since the last read, and a full read every 20 minutes. Unfinished runs' tickets are still read every 2 minutes. Tracker contract 1.16 adds the optional `changedSince`; a tracker without it is read as before.
