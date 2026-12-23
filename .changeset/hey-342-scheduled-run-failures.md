---
"atomaut": minor
---

`needs_attention` now lists a `scheduled-run-failed` item when a scheduled workflow's newest run failed on a served repository's default branch, and with `tickets.fixRedMain` on the board asks for one fix ticket. A later pass clears it. The code host contract is 4.19: `recentWorkflowRuns` takes an optional `event`.

Consumer-declaration: none -- the code host contract's minor only adds an optional argument, so no declaration changes
