---
"atomaut": minor
---

A ticket run can open a pull request that must not merge yet: `pr:open --hold "<what it waits for>"` opens it as a draft with that reason in its body, or holds one the run already has open. The board shows it as held on purpose with the reason, arms no auto-merge on it, starts no reviewer for it and does not call the ticket stuck. A run can only hold. The MCP server's new `hold_pr` holds any pull request of a ticket, and `release_pr` releases one: it marks it ready, ends the hold, asks the arm bot when it is approved and starts the review. A draft without a reason is still refused. Code host contract 5.17 adds the optional `setDraft`.
