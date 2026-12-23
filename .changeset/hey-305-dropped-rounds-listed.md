---
"atomaut": minor
---

A decision or feedback round that is dropped because its pull request merged is no longer silent: `needs_attention` lists it as `round-not-done`, and the board files a ticket for it. A start that finds the ticket completed by that merge drops the queued round instead of removing it.
