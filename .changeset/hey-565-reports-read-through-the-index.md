---
"atomaut": patch
---

The trace reports and the publisher read what they print through the store's index instead of parsing all of `events.ndjson`. The first run after this release rebuilds the index once, and the publisher's lease starts from a new history at 2 GB (HEY-565).
