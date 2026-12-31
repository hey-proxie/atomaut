---
"atomaut": patch
---

The files that claim, audit, guard and close rows no longer import each other in a circle. The acceptance check now knows that a command which asks GitHub through its imports needs a login, and refuses it in a job without one.
