---
"agent-org": patch
---

`fleet:batch-now` no longer clears `orchestrator` and types its order while that seat is out of usage allowance, or while the account's Claude allowance is paused: it reports `NOT WOKEN` with the reason, and you run it again once the allowance is back. Its comment on #914 now says `orchestrator` is to be woken if it can take a prompt, not that it is being woken.
