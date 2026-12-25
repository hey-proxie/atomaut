# The queue is a SQLite database on the host, and `queue.json` a small file for older readers

The board saved its whole queue in `queue.json`. On the a11ign host that reached 15.5 MB, of which 3% was about unfinished tickets, and every small change rewrote all of it (HEY-274). The state now lives in `tickets/board.db`, a SQLite database, with tables for live tickets, finished tickets, the run log and CI records, and one for the queue's other fields. The operator run's records have a table of their own, `operator_runs`, a row for each run (HEY-310). A change writes its own rows, in one transaction that is committed before the write is answered. The queue in memory is unchanged, so no transition, route or page changes.

`queue.json` stays, small. It names the database, and holds the few fields that programs outside the board read by path: the worktree prune, which can run from an older copy of the tool; the update that installs this release, which still runs the release before it; and the Settings page. It is written after the database, and only when what it says changed.

This replaces the storage part of ADR 0013. The log is still `Queue.runLog` in memory, by ticket, with the same caps.

## Considered options

- **A file per ticket.** Rejected: it needs revisioned names, a commit point and a cleanup of its own to do what a transaction does.
- **An append-only log.** Rejected: a finished run still changes, so the log would need compaction.
- **`node:sqlite` or a package.** Node has SQLite built in, and the board's Node (24.24.0, SQLite 3.54.1) loads it with no flag and no warning. Its documentation marks it "Stability: 1.2 - Release candidate" since v24.15.0, so its API may still change in a small way: `queue-store/database.ts` and the trace store's index (`src/trace/store/index-database.ts`, ADR 0033) use it. A package would add a native build to every install.
- **`synchronous = FULL`.** Rejected: it forces each commit to the disk, on the board thread and on a disk that is already the bottleneck. With `NORMAL` in WAL mode a commit survives the end of the process, as the renamed file did. A loss of power leaves the database whole, but can lose the last commits.

## Consequences

- The board thread is the only writer of the queue. For the operator's runs it opens a second connection for each read or write, and closes it: the transactions are synchronous, so the two never overlap. `operator_runs` is made when it is first needed, filled from `operator-runs.json` in the same transaction, and does not raise the database's version, so a release that does not know it still starts. Other processes read through `queue-store/read.ts`, which opens the database read-only. SQLite may leave `board.db-wal` and `board.db-shm` beside it: they are part of the database, so copy all three or none.
- The database holds the state once it is there. A `queue.json` that does not name it is newer only after `atomaut ticket:queue-export`, which leaves a mark in the database: then the file is moved in, and the old database is set aside. A release from before this one that ran without the export never had the whole queue, so what it saved is kept in a copy and not used (`docs/guide/troubleshooting.md`).
- A new database is made under another name, forced to the disk whole, and renamed. An empty database that `queue.json` names is refused, never read as a board with no runs.
- History is bounded in `queue-store/history.ts`, which names each kind's readers.
