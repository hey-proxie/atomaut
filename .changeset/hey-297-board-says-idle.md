---
"atomaut": patch
---

`needs_attention` lists `queue-held` when a slot has been free for 10 minutes with runs queued and none of them startable, naming the file that holds the most queued runs (else the ticket that blocks the most) and `start_anyway` for the oldest run held on it. `/api/health` serves the time as `figures.runs.idleHeldForMs`. `node src/ticket-mode/idle-queue/minutes.ts --days=<n>`, run in a checkout, counts each day's minutes of it from the run log.
