---
"atomaut": patch
---

A board that sets an exported database aside no longer starts a checkpoint thread on it, and the database can be closed with a wait for that thread's exit.
