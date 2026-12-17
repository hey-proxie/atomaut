---
"agent-org": minor
---

The board keeps a history of how many entries `/tmp` holds: each read, once a minute, adds a line to `tmp-entry-readings.jsonl` in the host's state directory, a failed read included, and lines older than 8 days are dropped (HEY-45). Nothing in the alert changes, and there is nothing to set up.
