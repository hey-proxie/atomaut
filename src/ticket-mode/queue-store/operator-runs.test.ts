/**
 * no-token: none -- the database and the old ledger are files in a temporary directory; nothing is run and no network is reached
 * HEY-310: the operator's runs are a row each in the board's database.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, test } from "node:test";
import { KEEP_DAYS, ledgerPath } from "../operator/ledger.ts";
import type { RunRecord } from "../operator/index.types.ts";
import { emptyQueue } from "./queue.ts";
import { QueueDatabase } from "./database.ts";
import { recordRun, runsAfter } from "./operator-runs.ts";
import type { RunsPlace } from "./operator-runs.types.ts";
import type { RunsTestPlace } from "./operator-runs.types.ts";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 6, 12);
const run = (at: number, over: Partial<RunRecord> = {}): RunRecord => ({ at, model: "haiku", offered: [], routed: [], actions: [], refused: [], state: "ok", costUsd: 0.01, ...over });

/** A state directory, with the board's database unless `database` is false, and the lines said there. */
function place({ database = true } = {}): RunsTestPlace {
  const stateDirectory = mkdtempSync(join(tmpdir(), "operator-runs-"));
  directories.push(stateDirectory);
  mkdirSync(join(stateDirectory, "tickets"));
  const path = join(stateDirectory, "tickets", "board.db");
  if (database) QueueDatabase.make(path, emptyQueue(2), () => {}).close();
  const lines: string[] = [];
  return { stateDir: stateDirectory, path, lines, log: (line) => { lines.push(line); } };
}

const oldFile = (stateDirectory: string, runs: readonly RunRecord[]): void => writeFileSync(ledgerPath(stateDirectory), `${JSON.stringify({ runs }, null, 2)}\n`);
const stored = (at: RunsPlace): readonly RunRecord[] | undefined => runsAfter(at, 0)?.runs;

/** Whether the database at `path` has the runs' table. */
function hasRunsTable(path: string): boolean {
  const database = new DatabaseSync(path);
  const found = database.prepare("SELECT 1 FROM sqlite_master WHERE name = 'operator_runs'").get();
  database.close();
  return found !== undefined;
}

test("recording a run writes its own row and not the other runs", () => {
  const at = place();
  const offered = Array.from({ length: 60 }, (_, index) => ({ kind: "crashed", key: `A11-${index}-of-a-long-list` }));
  oldFile(at.stateDir, Array.from({ length: 336 }, (_, index) => run(NOW - (336 - index) * 60_000, { offered })));
  const held = QueueDatabase.open(at.path);
  runsAfter(at, 0);
  const before = statSync(`${at.path}-wal`).size;
  recordRun(at, run(NOW, { offered }));
  const added = statSync(`${at.path}-wal`).size - before;
  held.close();
  assert.ok(added > 0 && added < 64 * 1024, `the log grew by ${added} bytes`);
});

test("a run of the same start replaces its record", () => {
  const at = place();
  recordRun(at, run(NOW, { state: "asking" }));
  recordRun(at, run(NOW, { state: "ok" }));
  assert.deepEqual(stored(at), [run(NOW)]);
});

test("recording a run drops the runs older than 14 days and keeps the rest", () => {
  const at = place();
  const kept = NOW - KEEP_DAYS * DAY + 1;
  for (const start of [NOW - KEEP_DAYS * DAY, kept, NOW]) recordRun(at, run(start));
  assert.deepEqual(stored(at)?.map((each) => each.at), [kept, NOW]);
});

test("only the runs after the given time are read", () => {
  const at = place();
  for (const start of [NOW - 2 * DAY, NOW - DAY, NOW]) recordRun(at, run(start));
  assert.deepEqual(runsAfter(at, NOW - DAY), { runs: [run(NOW)] });
});

test("the runs of the old file are moved in once, the file is left as it is, and the move is said", () => {
  const at = place();
  oldFile(at.stateDir, [run(NOW - DAY), run(NOW)]);
  const bytes = readFileSync(ledgerPath(at.stateDir), "utf8");
  assert.deepEqual(stored(at), [run(NOW - DAY), run(NOW)]);
  assert.equal(readFileSync(ledgerPath(at.stateDir), "utf8"), bytes);
  writeFileSync(ledgerPath(at.stateDir), "{ not read again");
  assert.deepEqual(stored(at), [run(NOW - DAY), run(NOW)]);
  assert.deepEqual(at.lines, [`operator: moved 2 runs from ${ledgerPath(at.stateDir)} into ${at.path}; the file is left as it is`]);
});

test("with no old file the table starts empty and nothing is said", () => {
  const at = place();
  assert.deepEqual(stored(at), []);
  assert.deepEqual(at.lines, []);
});

test("an old file that cannot be parsed, or is not a ledger, throws and leaves no table", () => {
  const [unparsed, wrong] = [place(), place()];
  writeFileSync(ledgerPath(unparsed.stateDir), "{ not json");
  writeFileSync(ledgerPath(wrong.stateDir), JSON.stringify({ runs: "none" }));
  assert.throws(() => runsAfter(unparsed, 0), /JSON/);
  assert.throws(() => runsAfter(wrong, 0), /is not the operator's ledger/);
  assert.deepEqual([hasRunsTable(unparsed.path), hasRunsTable(wrong.path)], [false, false]);
});

test("a row that is not a run record throws rather than being left out", () => {
  const at = place();
  stored(at);
  const database = new DatabaseSync(at.path);
  database.prepare("INSERT INTO operator_runs (at, value) VALUES (?, ?)").run(NOW, "{}");
  database.close();
  assert.throws(() => runsAfter(at, 0), /is not a run record/);
});

test("with no board.db nothing is read, recording throws, and no file is made", () => {
  const at = place({ database: false });
  assert.equal(runsAfter(at, 0), null);
  assert.throws(() => recordRun(at, run(NOW)), /was not recorded/);
  assert.equal(existsSync(at.path), false);
  assert.deepEqual(readdirSync(join(at.stateDir, "tickets")), []);
});

test("the queue reads back equal from a database that has the runs' table, and the version is still 1", () => {
  const at = place();
  const queue = QueueDatabase.open(at.path);
  const before = queue.read();
  recordRun(at, run(NOW));
  assert.deepEqual(queue.read(), before);
  queue.close();
  const database = new DatabaseSync(at.path);
  assert.deepEqual({ ...database.prepare("PRAGMA user_version").get() }, { user_version: 1 });
  database.close();
});
