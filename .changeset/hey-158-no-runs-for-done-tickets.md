---
"agent-org": patch
---

A ticket set Done or Canceled is never started (HEY-158). A queued run whose ticket the tracker reports completed, canceled or duplicate is dropped as it would start, with a line in the board's log, instead of opening a planner on it. The idle-blocker sweep no longer queues a ticket whose run a person dismissed, and says once that it leaves the ticket to a person.
