---
"agent-org": patch
---

A repo-held run's `needs_attention` item no longer outlives its ticket (HEY-211). A queued held run whose ticket is Done, Canceled or a duplicate is dropped from the queue by the repo-moves pass, and Remove (and `move_ticket`) rewrites the list at once. A held run whose stamped plan went stale is planned again at the tracker refresh, so queueing it again drops a moved repository from its plan; a planning run is not held by a repository hold.
