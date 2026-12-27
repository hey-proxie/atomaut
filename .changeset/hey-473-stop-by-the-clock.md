---
"atomaut": patch
---

`atomaut process stop` no longer leaves a failed unit: what would not end is killed by a deadline on the clock, the unit has 20 seconds to stop, and the record says the process was killed.
