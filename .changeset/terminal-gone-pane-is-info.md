---
"atomaut": patch
---

The terminal's `herdr events: pane_not_found: pane ... not found`, written when a pane closed just before the terminal subscribed to it, is no longer counted as an error. Every other `herdr events:` failure stays one.
