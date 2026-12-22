---
"atomaut": patch
---

The `not-starting` item of `needs_attention` counts the stall the watchdog counts (`noStartForMs`), so a run that became startable seconds ago no longer raises it, and its reason gives that figure.
