---
"agent-org": minor
---

The board records each span for which a ticket with no run on the board held queued runs back (HEY-48), and `agent-org doctor` decides A11-347's check from them. A span opens at the first pass that finds the "has no run on the board" note, in any of its four wordings, and closes at the first pass that does not, and is kept in `<stateDir>/tickets/no-run-spans.json` with the times the board was watching. `doctor` prints an `A11-347 check` row once 7 days are covered: a pass with the number of spans read and the longest, or a failure naming the ticket, the start and the length of the longest span over 30 minutes (an open span is counted to now). A record shorter than 7 days, or with a gap longer than 30 minutes, prints only an `A11-347 record` warning that says why it is not decided. A run with no board key reads it from the state folder, with no port and no paired browser.
