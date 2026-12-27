---
"atomaut": patch
---

The row-mode tick's systemd service and timer are no longer shipped (ADR 0019). An update removes them, and the shadow window's, from a host an older release installed them on. A kernel reboot no longer stops and starts the tick's timer.
