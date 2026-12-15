---
"agent-org": patch
---

A `workflow-not-starting` signal clears once the workflow's file on the default branch no longer declares the stuck event, or is gone. Before, a trigger found stuck stayed on `needs_attention` until a run on it started, and a workflow moved off the event creates no run, so the signal never cleared. A file the board cannot read, or cannot parse, still keeps the signal.
