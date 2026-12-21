---
"atomaut": patch
---

A wait a worker declared on another ticket now ends when a person lets go of it (HEY-248, step 1 of 3). Removing the `blocks` relation through the board (`unlink`), or removing it in the tracker after a read had listed it, or adding a decision to the ticket that the worker was not given, releases the run: it keeps its stopped record (so it resumes its own session and is not planned again), leaves `stoppedForBlocker.keys`, and starts. After a decision the board ignores the relation it recorded itself, on the run's own record, and the card says "Not waiting on A11-794: a person's decision ended the wait". The worker's brief says which ticket it no longer waits on and what ended the wait.
