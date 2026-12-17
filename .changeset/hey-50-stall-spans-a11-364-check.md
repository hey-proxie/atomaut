---
"agent-org": minor
---

The board records each stall in starting as a span (HEY-50), and `agent-org doctor` decides A11-364's check from them. A stall is what the watchdog counts (`noStartForMs`): queued runs could start, slots were free and nothing started. It begins when the stall began, not when a pass first saw it, and is kept in `<stateDir>/tickets/stall-spans.json` when it lasts a minute or more. `doctor` prints an `A11-364 check` row once 7 days are covered: a pass with the number of spans and the longest, or a failure naming the stall's start and length when one lasted over 10 minutes (an open stall is counted to now). A record of fewer than 7 days, or with a gap longer than 10 minutes, prints only an `A11-364 record` warning that says why it is not decided. A run with no board key reads it from the state folder, with no port and no paired browser.

The span rows of `doctor` now give a length under an hour to the second when it is not a whole minute (`10 min 30 s`, not `11 min`), for A11-347's check too.
