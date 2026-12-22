---
"atomaut": patch
---

The `not-starting` item of `needs_attention` counts the stall the watchdog counts (`noStartForMs`), so a run that became startable seconds ago no longer raises it, and its reason gives that figure. It is also listed when the watchdog's `no-start` restart was followed by no start and none has happened for over 20 minutes.
