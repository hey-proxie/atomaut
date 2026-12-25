/**
 * module: the operator's runs in the board's database (HEY-310, ADR 0024) -- a row for each run, keyed by its start, so recording one writes no other
 *
 * EACH CALL OPENS ITS OWN CONNECTION and closes it. The operator's sweep runs on the board thread, so that thread stays the only writer and its synchronous transactions cannot overlap the queue's.
 *
 * AN ABSENT TABLE SAYS THE RUNS HAVE NOT BEEN MOVED: the first call creates it and fills it from `operator-runs.json` in one transaction, so a stop in the middle leaves neither. The file is never changed, because an older release reads it
 * again. The table does not raise the database's version: a release that does not know it ignores it.
 *
 * THE DATABASE IS NEVER MADE HERE: the queue's first save renames a complete one into place, and an empty one is refused at the next start.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { queueFileOf } from "../../install/instance-queue.ts";
import { isRunRecord, KEEP_DAYS, ledgerPath, loadLedger } from "../operator/ledger.ts";
import type { OperatorLedger, RunRecord } from "../operator/index.types.ts";
import { inTransaction, openBoardDatabase } from "./database.ts";
import { DATABASE_FILE } from "./outside-file.ts";

/** Where the runs are: the board's state directory, and where the move is said. */
export type RunsPlace = Readonly<{ stateDir: string; log: (line: string) => void }>;

const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;

/**
 * The runs that started after `since`, oldest first, or null when the board has no database yet. The first call on a database moves the old file's runs into it. THROWS when they cannot be had: read as none, they would start a session at every turn and lose the day's count.
 * @param place where the runs are
 * @param since a time (ms)
 */
export function runsAfter(place: RunsPlace, since: number): OperatorLedger | null {
  return withRuns(place, (db, path) => {
    const rows = db.prepare("SELECT at, value FROM operator_runs WHERE at > ? ORDER BY at").all(since) as { at: number; value: string }[];
    return { runs: rows.map(({ at, value }) => recordOf(value, `${path}: the operator's run at ${at}`)) };
  });
}

/**
 * Record `run`, replacing the one of the same start, and drop the runs older than {@link KEEP_DAYS} days at that start. THROWS, with nothing changed, when it cannot.
 * @param place where the runs are
 * @param run the run's record
 */
export function recordRun(place: RunsPlace, run: RunRecord): void {
  const recorded = withRuns(place, (db) => {
    inTransaction(db, () => {
      put(db, run);
      db.prepare("DELETE FROM operator_runs WHERE at <= ?").run(run.at - KEEP_MS);
    });
    return true;
  });
  if (recorded === null) throw new Error(`the operator's run was not recorded: the board's database in ${place.stateDir} is not there`);
}

/** `work` over the database of `place`, the runs moved into it first, or null when there is no database. */
function withRuns<T>(place: RunsPlace, work: (db: DatabaseSync, path: string) => T): T | null {
  const path = join(dirname(queueFileOf(place)), DATABASE_FILE);
  if (!existsSync(path)) return null;
  return overBoard(path, (db) => {
    if (!hasTable(db)) moveIn(db, place, path);
    return work(db, path);
  });
}

/** `work` over the database at `path`, opened for it and closed after. */
function overBoard<T>(path: string, work: (db: DatabaseSync) => T): T {
  const db = openBoardDatabase(path);
  try {
    return work(db);
  } finally {
    db.close();
  }
}

const hasTable = (db: DatabaseSync): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'operator_runs'").get() !== undefined;

/** Make the table in `db`, the database at `path`, holding the runs of the old file in `stateDir`, and `log` how many when there is such a file. THROWS, with no table, when the file cannot be read. */
function moveIn(db: DatabaseSync, { stateDir, log }: RunsPlace, path: string): void {
  const file = ledgerPath(stateDir);
  const { runs } = loadLedger(stateDir);
  inTransaction(db, () => {
    db.exec("CREATE TABLE operator_runs (at INTEGER PRIMARY KEY, value TEXT NOT NULL)");
    for (const run of runs) put(db, run);
  });
  if (existsSync(file)) log(`operator: moved ${runs.length} runs from ${file} into ${path}; the file is left as it is`);
}

function put(db: DatabaseSync, run: RunRecord): void {
  db.prepare("INSERT INTO operator_runs (at, value) VALUES (?, ?) ON CONFLICT (at) DO UPDATE SET value = excluded.value").run(run.at, JSON.stringify(run));
}

/** The run's record a row holds as `value`. THROWS, naming the row by `which`, when it holds something else. */
function recordOf(value: string, which: string): RunRecord {
  const parsed: unknown = JSON.parse(value);
  if (!isRunRecord(parsed)) throw new Error(`${which} is not a run record, so no operator run starts until the row is repaired or removed`);
  return parsed;
}
