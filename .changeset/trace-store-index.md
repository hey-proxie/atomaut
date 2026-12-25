---
"atomaut": patch
---

The trace ingest reads and writes only what is new: a SQLite index beside the store replaces the whole-store read on every run and the hourly rewrite. `--ingest` now prints the duplicate count on every run, and its memory lease starts at 1 GB.
