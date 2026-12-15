---
"agent-org": patch
---

`agent-org mcp`'s `remove` no longer says "removed" for a run it did not remove. The board's `remove` takes only a queued run and now answers 409 with the reason for any other (a finished run is dismissed, a running one is stopped), and the tool says "removed" only when the run has left the board. A new `dismiss` tool (`confirm: true`) takes a finished run off the board as the card's Dismiss does, and `needs_attention` names it for a finished Needs-you run.
