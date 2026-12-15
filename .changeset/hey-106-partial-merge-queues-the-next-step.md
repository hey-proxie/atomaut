---
"agent-org": patch
---

After a partial merge whose remaining plan step is free to start, the board queues that step even when a round on the merged pull request had left the step recorded as open. `queue` on a finished ticket with a step left now queues that step, and a finished ticket with none says why it queued nothing, instead of answering "already queued". `needs_attention` names the remaining step and `queue` as the action that starts it.
