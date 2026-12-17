---
"agent-org": patch
---

The watchdog no longer restarts a board for `no-start` when its queued run only just became startable (HEY-49). A run held behind a blocker is not startable, so the time it waits is no stall: the restart of 2026-10-30 09:05 came 15.5 min after the last start, a minute after the blocker let go, and was false. The stall now counts from the later of the last start and the moment a run became startable (`noStartForMs`). The restart's detail says how long the run has been startable, and the watchdog logs why it leaves alone a board whose queued runs all wait. The 10-minute, 5-minute and 30-second limits are unchanged.
