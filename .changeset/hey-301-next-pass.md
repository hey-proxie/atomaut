---
"atomaut": patch
---

A plan step that repeats no longer stops after each pass: the board queues the next pass itself, moves on when the worker says the loop is done, and asks a person after three passes in a row with nothing merged. `queue` on a finished pass starts the next one.
