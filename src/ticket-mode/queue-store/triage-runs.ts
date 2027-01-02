/**
 * module: the triage runs, their verdicts and the tickets they file, in the board's database (HEY-675) -- three tables, one row for each run, judged note and filing
 *
 * EACH CALL OPENS ITS OWN CONNECTION and closes it. The board calls them through `triage-record.ts`, on a thread of their own, so none holds the board's thread. The tables are the only ones that thread writes, and
 * the queue's writer waits on its short transactions as on any other's. They are made by the first run, and do not raise the database's version: a release that does not know them ignores them.
 *
 * THE DATABASE IS NEVER MADE HERE: the queue's first save renames a complete one into place. With none, a read answers null and a write THROWS, so that no run starts that could not be recorded. The ticket hook already
 * refuses a worker any write to `board.db`.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { queueFileOf } from "../../install/instance-queue.ts";
import { inTransaction, openBesideThread } from "./database.ts";
import type { BoardWork } from "./operator-runs.types.ts";
import { DATABASE_FILE } from "./outside-file.ts";
import type { StoredValueRow, TriageFiling, TriagePlace, TriageRecord, TriageRun, TriageVerdict } from "./triage-runs.types.ts";

/** How long a run's record is kept. */
export const RUN_KEEP_DAYS = 35;

const KEEP_MS = RUN_KEEP_DAYS * 24 * 60 * 60 * 1000;

const TABLES = `CREATE TABLE IF NOT EXISTS triage_runs (at INTEGER PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS triage_verdicts (id TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS triage_filings (id TEXT PRIMARY KEY, value TEXT NOT NULL)`;

/** What the record of `place` holds, or null when the board has no database yet. */
export function triageRecord(place: TriagePlace): TriageRecord | null {
  return overTables(place, (database) => {
    const last = database.prepare("SELECT value FROM triage_runs ORDER BY at DESC LIMIT 1").get() as StoredValueRow | undefined;
    const done = database.prepare(`SELECT value FROM triage_runs WHERE json_extract(value, '$.state') = 'done' AND (json_extract(value, '$.notes') > 0
      OR json_array_length(value, '$.found.acted.filed') > 0 OR json_array_length(value, '$.found.acted.closed') > 0) ORDER BY at DESC LIMIT 1`).get() as StoredValueRow | undefined;
    const rows = database.prepare("SELECT value FROM triage_verdicts").all() as StoredValueRow[];
    const filings = database.prepare("SELECT value FROM triage_filings").all() as StoredValueRow[];
    return { lastRun: runIn(last), lastDone: runIn(done), verdicts: parsed<TriageVerdict>(rows), filings: parsed<TriageFiling>(filings) };
  });
}

/**
 * Record `run`, replacing the one of the same start, with the `verdicts` it reached, and drop the runs older than {@link RUN_KEEP_DAYS} days at that start. THROWS, with nothing changed, when it cannot.
 * @param place where the record is
 * @param run the run's record
 * @param verdicts what it judged
 */
export function recordTriage(place: TriagePlace, run: TriageRun, verdicts: readonly TriageVerdict[] = []): void {
  written(place, (database) => {
    put(database, run);
    for (const verdict of verdicts) keepVerdict(database, verdict);
    database.prepare("DELETE FROM triage_runs WHERE at <= ?").run(run.at - KEEP_MS);
    database.prepare("DELETE FROM triage_verdicts WHERE json_extract(value, '$.closed.at') <= ?").run(run.at - KEEP_MS);
    database.prepare("DELETE FROM triage_filings WHERE json_extract(value, '$.at') <= ?").run(run.at - KEEP_MS);
  });
}

/**
 * Replace each of `verdicts` as it is given: what acting on them, or opening one again, changes.
 * @param place where the record is
 * @param verdicts the verdicts as they now are
 */
export function saveVerdicts(place: TriagePlace, verdicts: readonly TriageVerdict[]): void {
  written(place, (database) => {
    for (const verdict of verdicts) keepVerdict(database, verdict);
  });
}

/**
 * Record `filing`, replacing the one of its id.
 * @param place where the record is
 * @param filing a ticket set out to be filed
 */
export function saveFiling(place: TriagePlace, filing: TriageFiling): void {
  written(place, (database) => {
    database.prepare("INSERT INTO triage_filings (id, value) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value").run(filing.id, JSON.stringify(filing));
  });
}

/**
 * Drop the filing `id`, which the tracker did not take, so that it counts toward no ceiling.
 * @param place where the record is
 * @param id the filing
 */
export function dropFiling(place: TriagePlace, id: string): void {
  written(place, (database) => { database.prepare("DELETE FROM triage_filings WHERE id = ?").run(id); });
}

/** Write `verdict` to `database`, keeping what happens once to its note, so that no write of an older reading takes it back. */
function keepVerdict(database: DatabaseSync, verdict: TriageVerdict): void {
  const value = JSON.stringify({ ...verdict, ...settledOnce(database, verdict.id) });
  database.prepare("INSERT INTO triage_verdicts (id, value) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value").run(verdict.id, value);
}

/** What happens once to a note, as `database` has it of the note `id`, which a new verdict on it keeps: a person opening it again, and its second try. */
function settledOnce(database: DatabaseSync, id: string): Pick<TriageVerdict, "reopened" | "isRetried"> {
  const row = database.prepare("SELECT value FROM triage_verdicts WHERE id = ?").get(id) as StoredValueRow | undefined;
  const { reopened, isRetried } = row === undefined ? {} as Partial<TriageVerdict> : JSON.parse(row.value) as TriageVerdict;
  return { ...(reopened !== undefined && { reopened }), ...(isRetried === true && { isRetried }) };
}

const runIn = (row: StoredValueRow | undefined): TriageRun | null => (row === undefined ? null : JSON.parse(row.value) as TriageRun);

const parsed = <Value>(rows: readonly StoredValueRow[]): Value[] => rows.map(({ value }) => JSON.parse(value) as Value);

/**
 * Drop the verdicts of the notes `ids`: they left the held list, or gained a finding nobody judged.
 * @param place where the record is
 * @param ids the notes
 */
export function dropVerdicts(place: TriagePlace, ids: readonly string[]): void {
  if (ids.length === 0) return;
  written(place, (database) => {
    const drop = database.prepare("DELETE FROM triage_verdicts WHERE id = ?");
    for (const id of ids) drop.run(id);
  });
}

/**
 * Record as `interrupted` every run that still reads as under way at `now`: the board that ran it has ended, and nothing of it was acted on.
 * @param place where the record is
 * @param now the time (ms)
 * @returns how many there were
 */
export function interruptRuns(place: TriagePlace, now: number): number {
  return overDatabase(place, (database) => {
    if (database.prepare("SELECT 1 FROM sqlite_master WHERE name = 'triage_runs'").get() === undefined) return 0;
    const rows = database.prepare("SELECT value FROM triage_runs").all() as StoredValueRow[];
    const underWay = rows.map(({ value }) => JSON.parse(value) as TriageRun).filter(({ state }) => state === "running");
    inTransaction(database, () => {
      for (const run of underWay) put(database, { ...run, state: "interrupted", endedAt: now });
    });
    return underWay.length;
  }) ?? 0;
}

function put(database: DatabaseSync, run: TriageRun): void {
  database.prepare("INSERT INTO triage_runs (at, value) VALUES (?, ?) ON CONFLICT (at) DO UPDATE SET value = excluded.value").run(run.at, JSON.stringify(run));
}

/** `work` over the database of `place` in one transaction. THROWS when there is no database. */
function written(place: TriagePlace, work: BoardWork<void>): void {
  const done = overTables(place, (database) => {
    inTransaction(database, () => { work(database); });
    return true;
  });
  if (done === null) throw new Error(`the triage run was not recorded: the board's database in ${place.stateDir} is not there`);
}

/** `work` over the database of `place`, its tables made first, or null when there is no database. */
function overTables<Answer>(place: TriagePlace, work: BoardWork<Answer>): Answer | null {
  return overDatabase(place, (database) => {
    database.exec(TABLES);
    return work(database);
  });
}

/** `work` over the database of `place`, or null when there is none. */
function overDatabase<Answer>(place: TriagePlace, work: BoardWork<Answer>): Answer | null {
  const path = join(dirname(queueFileOf(place)), DATABASE_FILE);
  if (!existsSync(path)) return null;
  using database = openBesideThread(path);
  return work(database);
}
