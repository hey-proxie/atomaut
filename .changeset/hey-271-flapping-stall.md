---
"atomaut": patch
---

`needs_attention` lists `not-starting` for a stall that comes and goes: when nothing has started for 20 minutes and queued runs could start for more than 20 minutes in all since the last start, though never long enough at once for the watchdog to restart the board. `/api/health` serves that total as `figures.runs.startableInAllMs`.
