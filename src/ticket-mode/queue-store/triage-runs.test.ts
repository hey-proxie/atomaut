/**
 * HEY-675: the triage runs and their verdicts are rows in the board's database.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QueueDatabase } from "./database.ts";
import { emptyQueue } from "./queue.ts";
import { dropFiling, dropVerdicts, interruptRuns, recordTriage, RUN_KEEP_DAYS, saveFiling, saveVerdicts, triageRecord } from "./triage-runs.ts";
import type { TriageRun, TriageVerdict } from "./triage-runs.types.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 0, 1);
const run = (at: number, state: TriageRun["state"] = "done"): TriageRun => ({ at, state, due: "idle", notes: 1 });
const verdict = (id: string, at = NOW): TriageVerdict => ({ id, at, members: [id], text: [], verdict: { id, verdict: "file", impact: "i", importance: "low" } });

/** A state directory with the board's database. */
function place() {
  const at = bare();
  QueueDatabase.make(at.path, emptyQueue(2), () => {}).close();
  return at;
}

/** A state directory with no database yet. */
function bare() {
  const directory = temporaryDirectory("triage-runs-");
  mkdirSync(join(directory, "tickets"));
  return { stateDir: directory, path: join(directory, "tickets", "board.db") };
}

test("the last run and every verdict are read back, a run or verdict of the same key replacing its record", () => {
  const at = place();
  assert.deepEqual(triageRecord(at), { lastRun: null, lastDone: null, verdicts: [], filings: [] });
  recordTriage(at, run(NOW - DAY));
  recordTriage(at, run(NOW, "running"), [verdict("a", NOW - DAY), verdict("b")]);
  recordTriage(at, run(NOW), [verdict("a")]);
  assert.deepEqual(triageRecord(at), { lastRun: run(NOW), lastDone: run(NOW), verdicts: [verdict("a"), verdict("b")], filings: [] });
  dropVerdicts(at, ["a"]);
  assert.deepEqual(triageRecord(at)?.verdicts, [verdict("b")]);
});

test("HEY-675: the last run that ended done is read beside a later one that did not", () => {
  const at = place();
  recordTriage(at, run(NOW - DAY));
  recordTriage(at, run(NOW, "failed"));
  assert.deepEqual([triageRecord(at)?.lastRun, triageRecord(at)?.lastDone], [run(NOW, "failed"), run(NOW - DAY)]);
});

test("a run is kept for 35 days, and a verdict for as long as it is not dropped", () => {
  const at = place();
  recordTriage(at, run(NOW - RUN_KEEP_DAYS * DAY, "running"), [verdict("old", NOW - RUN_KEEP_DAYS * DAY)]);
  recordTriage(at, run(NOW - RUN_KEEP_DAYS * DAY + 1, "running"));
  recordTriage(at, run(NOW));
  assert.equal(interruptRuns(at, NOW), 1, "only the run inside the 35 days is left to interrupt");
  assert.deepEqual(triageRecord(at)?.verdicts.map(({ id }) => id), ["old"]);
});

test("with no board.db nothing is read, a write throws, and no file is made", () => {
  const at = bare();
  assert.equal(triageRecord(at), null);
  assert.equal(interruptRuns(at, NOW), 0);
  dropVerdicts(at, []);
  assert.throws(() => recordTriage(at, run(NOW)), /was not recorded/);
  assert.equal(existsSync(at.path), false);
});

test("a board that never ran triage gets no table from the look for an interrupted run", () => {
  const at = place();
  assert.equal(interruptRuns(at, NOW), 0);
  using database = new DatabaseSync(at.path, { readOnly: true });
  assert.deepEqual(database.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'triage%'").all(), []);
});

const filing = (id: string, at: number) => ({ id, at, ids: [id], importance: "low", serves: true }) as const;

test("a filing is replaced by its id and dropped by it; closed notes and filings are kept for 35 days", () => {
  const at = place();
  const old = NOW - RUN_KEEP_DAYS * DAY;
  recordTriage(at, run(old), [verdict("open", old), { ...verdict("closed", old), closed: { at: old, reason: "r" } }]);
  saveFiling(at, filing("old", old));
  saveFiling(at, filing("new", NOW));
  saveFiling(at, { ...filing("new", NOW), key: "A-1" });
  saveFiling(at, filing("refused", NOW));
  dropFiling(at, "refused");
  recordTriage(at, run(NOW));
  assert.deepEqual([triageRecord(at)?.verdicts.map(({ id }) => id), triageRecord(at)?.filings], [["open"], [{ ...filing("new", NOW), key: "A-1" }]]);
});

test("a new verdict on a note a person opened again still says so", () => {
  const at = place();
  recordTriage(at, run(NOW - DAY), [verdict("a")]);
  saveVerdicts(at, [{ ...verdict("a"), reopened: NOW }]);
  recordTriage(at, run(NOW), [verdict("a")]);
  assert.equal(triageRecord(at)?.verdicts[0].reopened, NOW);
});
