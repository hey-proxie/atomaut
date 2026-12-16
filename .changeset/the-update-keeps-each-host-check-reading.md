---
"agent-org": patch
---

After an update moves the release, agent-org keeps what the new release's `host:check` reports, one line per update, in `host-check-history.jsonl` in agent-org's home. `agent-org doctor` reads the last 7 days of it: its `host-check history` row fails when a DIVERGED, DRIFTED or `host-install-pending` finding on a unit lasted from one update to the next, or when a move left no reading.
