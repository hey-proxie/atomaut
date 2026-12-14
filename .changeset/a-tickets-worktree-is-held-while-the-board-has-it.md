---
"agent-org": patch
---

The worktree prune no longer removes a ticket-mode worktree while the board's queue has its ticket unsettled, or while its run is live. `ticket:worktree` attaches the ticket's own branch again when its folder is gone, and says how many commits it holds.
