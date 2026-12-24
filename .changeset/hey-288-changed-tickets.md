---
"atomaut": patch
---

The board reads a ticket's state and description again only when Linear says it changed: one query every 2 minutes for the tickets updated since the last read, and a full read every 20 minutes. Tracker contract 1.16 adds the optional `changedSince`; a tracker without it is read as before.
