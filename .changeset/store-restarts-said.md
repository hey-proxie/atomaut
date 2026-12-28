---
"atomaut": minor
---

A container of the monitoring store that restarted, or was killed for memory, is now said on the store host's board, with its name, how often in the last 24 hours and why (its own memory limit, the host's memory, or neither). `needs_attention` lists it in its Health lane, and `check_in` counts it and adds a `Store:` line. Nothing has to be set.
