---
"atomaut": minor
---

With the optional monitoring stack, each failure that alerts is now one `failure-repeats` item of `needs_attention`, and `atomaut errors` (and the MCP tool `errors`) lists failed units and repeated errors. The board's main failure lines end with `error=<code>`, `ticket=` and `run=`, and the board can send its call counts to the store. Set `tickets.monitoring` to turn it on; run the store's install again for the new rules and the Viewer token (HEY-289).
