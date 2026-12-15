---
"agent-org": patch
---

`needs_attention` no longer lists a queued run as `stalled` while it waits on its blockers. A run held by an open blocker ticket, by the overlap with a run that holds its files, or by the reservation of an older queued run is waiting its turn, whatever its holder is doing and whether the holder is on the queue or not; the holder is reported once, at the root. A run whose blocker was canceled or completed, whose plan or blockers could not be read, or that a session holds, is still listed.
