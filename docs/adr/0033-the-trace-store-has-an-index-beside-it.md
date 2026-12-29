# The trace store stays a file of lines, with a SQLite index beside it

The trace ingest read all of `events.ndjson` on every run and rewrote it once an hour to correct a few lines (HEY-403). The file stays the store. `events.ndjson.index.db`, a SQLite database, holds where each event is and which ones still wait for something, so an ingest reads and writes in proportion to what is new. A corrected event is appended and its old line is overwritten in place with newline bytes, which every reader skips, so the file still has one line per id.

## Considered options

- **The events in SQLite.** Rejected: on a synthetic store of 4.2 million events it cost the same per run as the index, and it would have needed a migration, a new receiver, a change to every reader and a way back for an older release.
- **Append corrections and leave the old lines.** Rejected: an id would be on two lines, which the duplicate check exists to refuse, and the file would need a full rewrite in the end.
- **Keep unkeyed calls out of the store until they are keyed.** Rejected: every report would have to read a second source.

## Consequences

- The index is derived. When it is missing, of another version or does not match the file, it is deleted and rebuilt from the file. It is never migrated or backed up.
- The index takes about 45% of the store's size on disk.
- The reports read through it too (HEY-565): it also holds the rows and pull requests each event names, an index by kind and time that leaves out `gh_call` and `api_request`, and each turn's session, so it is larger than it was. An index may select more than a report wants, never less: the report's own filter decides.
- Blanked lines take space until a person runs `compact-store`.
- Every write to the store goes through the index's write transaction, except the OTLP receiver's appends, which the next ingest indexes.
