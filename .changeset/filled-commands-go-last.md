---
"atomaut": patch
---

The commands of a ticket the board queued itself get their cores after the others' (HEY-523): they are served last, wait while any other command waits, and its elastic leases do not grow meanwhile. One exception: a run that already holds a lease is not held back when it asks again.
