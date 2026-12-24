---
"atomaut": patch
---

The drained kernel reboot now names this host's own units (under its `units.prefix`) and works on a host that serves tickets. It holds the board's starts, waits for the board's live runs and for agents working in the tickets session, and only then reboots. A host with a newer kernel installed will now reboot unattended at 05:30 London when nothing is busy; a busy one defers to the next night.
