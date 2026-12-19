---
"agent-org": patch
---

The ticket-mode guide now says how a repeating plan step words its `Partial:` line (HEY-200): `pass <N> of step <S> (repeats)`, which queues nothing on merge, reads Waiting while the run is live, and is listed as `stalled` after `tickets.stallTimeoutHours.run` with no new event.
