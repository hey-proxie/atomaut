---
"agent-org": patch
---

While the tracker holds more than 85% of its plan's limit, the board archives closed tickets sooner (HEY-189): canceled ones after 1 day and done ones after 2, instead of 7, still only when nothing needs them, oldest first. Each archive pass logs one line with the count it read and the waits in force. `ClosedTicket` gains an optional `canceled`, which the Linear plugin and the fake tracker fill.
