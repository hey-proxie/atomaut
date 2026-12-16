---
"agent-org": patch
---

A change to a ticket's Decisions is now answered before the runs already queued. The round it starts joined the end of the queue, so its pull requests could merge while it waited for a slot, and the board then dropped it with no push and no reply. It now takes the next free slot, ahead of every other queued run; several such rounds start in the order their changes came. A round already queued to answer feedback or your Respond moves there when the Decisions change, and a Decisions round that is retried keeps the place. The holds every run has still apply, and a queued run with a pull request stacked on it can still go first.
