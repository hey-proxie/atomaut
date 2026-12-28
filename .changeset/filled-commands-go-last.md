---
"atomaut": patch
---

The commands of a ticket the board queued itself get their cores after the others' (HEY-523): they are served last, wait while any other command waits, and its elastic leases do not grow meanwhile. It is not held back when its run already holds a lease, or behind a command that cannot start while the live runs use what they use now, or that has been short of memory for 10 minutes: each could wait on the filled run itself.
