---
"atomaut": patch
---

The age-out of what a killed run leaves in `~/.cache/atomaut/tmp` now runs. A new `tmp-ageout.timer` runs atomaut's own tmpfiles rule hourly, and no other rule of yours. The rule now leaves session folders (`run-t-*`) alone. `host:check` reports the timer when it is not installed or not enabled.
