/** no-token: none -- the board's files in a temporary directory; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import { toolRootsInUse } from "../queue/queue-pins.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, loadQueue, queueWriter, saveQueue } from "../queue.ts";
import { QueueDatabase } from "./database.ts";
import { openQueueFiles, type QueueFiles } from "./files.ts";
import { outsideText } from "./outside-file.ts";
import { queueOf, withFields } from "./queue-fixture.ts";
import { readQueueAt } from "./read.ts";

const MAX = 3;

/** A queue with a live run, a finished one, one that is queued, and the log and CI of a ticket that left. */
const QUEUE: Queue = {
  ...withFields(withFields(queueOf("NBF-1", "NBF-2", "NBF-3"), "NBF-1", { phase: "running", workspace: "w1", toolRoot: "/t/v1" }), "NBF-2", { phase: "finished", trackerState: "started", workspace: "w2", toolRoot: "/t/v2" }),
  runLog: { "NBF-9": [{ at: 1, kind: "dismissed" }], "NBF-1": [{ at: 2, kind: "dismissed" }] }, ciSpend: { "NBF-9": { runs: {}, readAt: 1 } }, ciBudget: 300,
};

/** A board's folder, with how to open its files as a starting board does; `said` is what the opens logged. */
function folder() {
  const dir = tmpDir("queue-files-");
  const path = join(dir, "queue.json");
  const said: string[] = [];
  return { dir, path, said, database: join(dir, "board.db"), open: (): QueueFiles => openQueueFiles({ path, max: MAX, log: (line) => void said.push(line) }) };
}

/** The rows of each table of the database at `path`, by key. */
function tablesOf(path: string): Record<string, string[]> {
  const db = new DatabaseSync(path, { readOnly: true });
  const keys = (table: string) => db.prepare(`SELECT key FROM ${table} ORDER BY key`).all().map((row) => String(row.key));
  const tables = Object.fromEntries(["live_tickets", "finished_tickets", "run_log", "ci_spend"].map((table) => [table, keys(table)]));
  db.close();
  return tables;
}

/** Every row of the database at `path` as `<table> <key> <value>`. */
function rowsOf(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = ["live_tickets", "finished_tickets", "run_log", "ci_spend", "board"].flatMap((table) => db.prepare(`SELECT key, value FROM ${table}`).all().map((row) => `${table} ${String(row.key)} ${String(row.value)}`));
  db.close();
  return rows;
}

test("HEY-274: a saved queue is read back equal, by the next start and by another process, with each kind in its own table", () => {
  const { open, path, database } = folder();
  open().save(QUEUE);
  assert.deepEqual(open().queue, QUEUE);
  assert.deepEqual(readQueueAt(path, MAX), QUEUE);
  assert.deepEqual(Object.keys(readQueueAt(path, MAX).runLog ?? {}), ["NBF-9", "NBF-1"], "in the order they were first logged");
  assert.deepEqual(tablesOf(database), { live_tickets: ["NBF-1", "NBF-3"], finished_tickets: ["NBF-2"], run_log: ["NBF-1", "NBF-9"], ci_spend: ["NBF-9"] });
});

test("HEY-274: a save changes the rows of what changed and no other", () => {
  const { open, database } = folder();
  const files = open();
  files.save(QUEUE);
  const before = rowsOf(database);
  files.save(withFields(QUEUE, "NBF-1", { trackerState: "started" }));
  const changed = rowsOf(database).filter((row) => !before.includes(row));
  assert.deepEqual(changed.map((row) => row.split(" ").slice(0, 2)), [["live_tickets", "NBF-1"]]);
});

test("HEY-274: a save makes JSON of the runs that changed alone, so its time on the board thread does not grow with the board", () => {
  const files = folder().open();
  const made: string[] = [];
  const counted = (entry: Entry): Entry => Object.defineProperty({ ...entry }, "toJSON", { value: () => { made.push(entry.ticket.key); return entry; } });
  const queue: Queue = { ...QUEUE, entries: QUEUE.entries.map(counted) };
  files.save(queue);
  assert.deepEqual(made.splice(0).sort(), ["NBF-1", "NBF-2", "NBF-3"]);
  files.save({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "NBF-1" ? counted({ ...entry, trackerState: "started" }) : entry)) });
  assert.deepEqual(made, ["NBF-1"]);
});

test("HEY-274: a run that finishes moves table, one taken off is gone, and the order and a dropped field are kept", () => {
  const { open, path, database } = folder();
  const files = open();
  files.save(QUEUE);
  const finished = withFields(QUEUE, "NBF-1", { phase: "finished" });
  const next: Queue = { ...finished, entries: [finished.entries[1]!, finished.entries[0]!], ciBudget: undefined, runLog: { "NBF-1": QUEUE.runLog!["NBF-1"]! } };
  files.save(next);
  assert.deepEqual(tablesOf(database), { live_tickets: [], finished_tickets: ["NBF-1", "NBF-2"], run_log: ["NBF-1"], ci_spend: ["NBF-9"] });
  const read = readQueueAt(path, MAX);
  assert.deepEqual([read.entries.map(({ ticket }) => ticket.key), "ciBudget" in read], [["NBF-2", "NBF-1"], false]);
});

test("HEY-274: a save that fails saves nothing of the change, and the next one saves it all", () => {
  const { open, path } = folder();
  const files = open();
  files.save(QUEUE);
  const twice: Queue = { ...QUEUE, ciBudget: 1, entries: [...QUEUE.entries, QUEUE.entries[0]!] };
  assert.throws(() => files.save(twice), /holds a ticket twice/);
  assert.deepEqual(readQueueAt(path, MAX), QUEUE);
  files.save({ ...QUEUE, ciBudget: 1 });
  assert.deepEqual(readQueueAt(path, MAX), { ...QUEUE, ciBudget: 1 });
});

test("HEY-274: `queue.json` beside the database is what an older release's `update` reads: the live runs and the version folders in use", () => {
  const { open, path } = folder();
  const queue = queueWriter({ ...QUEUE, publish: { id: "p1", keys: [], prs: [], phase: "running", queuedAt: 1, toolRoot: "/t/v3" } }, { id: "w1", request: "r", mode: "quick", placement: "auto", form: {} }, 1);
  open().save(queue);
  const small = loadQueue(path, 9);
  assert.deepEqual([small.max, small.paused, liveRunCount(small), toolRootsInUse(small)], [queue.max, queue.paused, liveRunCount(queue), toolRootsInUse(queue)]);
  assert.deepEqual(toolRootsInUse(small), ["/t/v1", "/t/v2", "/t/v3"]);
  assert.equal(small.writers?.length, 1);
});

test("HEY-274: a `queue.json` that says the same is not written again", () => {
  const { open, path } = folder();
  const files = open();
  files.save(QUEUE);
  const { ino } = statSync(path);
  files.save({ ...QUEUE, ciBudget: 5 });
  assert.equal(statSync(path).ino, ino);
  files.save({ ...QUEUE, paused: !QUEUE.paused });
  assert.notEqual(statSync(path).ino, ino, "written beside it and renamed over it");
});

test("HEY-274: an old `queue.json` is moved once, read back equal, and kept byte for byte", () => {
  const { open, path, dir, said } = folder();
  saveQueue(path, QUEUE);
  const old = readFileSync(path, "utf8");
  assert.deepEqual(open().queue, QUEUE);
  assert.equal(readFileSync(join(dir, "queue.v1.json"), "utf8"), old);
  assert.match(said.join("\n"), /: 3 runs, 2 run logs and 1 CI records, read back and equal; the old file is kept as .*queue\.v1\.json$/);
  assert.deepEqual(open().queue, QUEUE);
  assert.equal(said.length, 1, "the second start moves nothing");
});

test("HEY-274: a move stopped before `queue.json` was replaced is made again by the next start, with one copy kept", () => {
  const { open, path, dir } = folder();
  saveQueue(path, QUEUE);
  const old = readFileSync(path);
  open();
  writeFileSync(path, old);
  assert.deepEqual(open().queue, QUEUE);
  assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith("queue.v1")), ["queue.v1.json"]);
});

test("HEY-274: a `queue.json` that is no queue, and a database of a later release, refuse the start and are left as they were", () => {
  const { open, path, database } = folder();
  writeFileSync(path, "{ not json");
  assert.throws(open, SyntaxError);
  assert.equal(readFileSync(path, "utf8"), "{ not json");
  const later = new DatabaseSync(database);
  later.exec("PRAGMA user_version = 99");
  later.close();
  writeFileSync(path, outsideText(QUEUE));
  assert.throws(open, /version 99/);
  assert.throws(() => readQueueAt(path, MAX), /version 99/);
  assert.equal(readFileSync(path, "utf8"), outsideText(QUEUE));
  saveQueue(path, QUEUE);
  assert.deepEqual(open().queue, QUEUE, "beside a whole queue.json such a database is set aside");
});

test("HEY-274: what does not read back as it was written is not moved, and `queue.json` stays in force", () => {
  const { open, path, database } = folder();
  saveQueue(path, QUEUE);
  const whole = readFileSync(path, "utf8");
  const opened = QueueDatabase.open(database);
  assert.throws(() => opened.replaceAll(QUEUE, () => { throw new Error("it differs"); }), /it differs/);
  assert.deepEqual(opened.read().entries, []);
  opened.close();
  assert.equal(readFileSync(path, "utf8"), whole);
  assert.deepEqual(open().queue, QUEUE);
});

test("HEY-274: a whole `queue.json` an older release saved since is moved in, and the database before it is set aside", () => {
  const { open, path, dir, said } = folder();
  open().save(QUEUE);
  const since: Queue = { ...QUEUE, ciBudget: 7 };
  saveQueue(path, since);
  assert.deepEqual(open().queue, since);
  assert.equal(readdirSync(dir).filter((name) => /^board\..+\.db$/.test(name)).length, 1);
  assert.match(said[0] ?? "", /is newer than/);
});

test("HEY-274: an older release that ran on the small `queue.json` does not replace the state: the database holds, and what it saved is kept", () => {
  const { open, path, dir, said } = folder();
  open().save(QUEUE);
  saveQueue(path, loadQueue(path, MAX));
  assert.deepEqual(open().queue, QUEUE);
  assert.match(said.join("\n"), /only part of the queue/);
  assert.equal(readdirSync(dir).filter((name) => name.includes("older-release")).length, 1);
});

test("HEY-274: a small `queue.json` a stop left behind the database is brought up to it", () => {
  const { open, path } = folder();
  const files = open();
  files.save(QUEUE);
  const behind = readFileSync(path);
  files.save({ ...QUEUE, max: 8 });
  writeFileSync(path, behind);
  assert.equal(open().queue.max, 8);
  assert.equal(loadQueue(path, 1).max, 8);
});

test("HEY-274: a database that is gone refuses the start and every read, and a `queue.json` that is gone is written again", () => {
  const { open, path, database } = folder();
  open().save(QUEUE);
  rmSync(path);
  assert.deepEqual(open().queue, QUEUE);
  assert.ok(existsSync(path));
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${database}${suffix}`, { force: true });
  assert.throws(open, /which is not there/);
  assert.throws(() => readQueueAt(path, MAX));
});

test("HEY-274: a board that never ran is an empty queue, and opening it writes no file", () => {
  const { open, path, dir } = folder();
  assert.deepEqual([open().queue, readQueueAt(path, MAX)], [emptyQueue(MAX), emptyQueue(MAX)]);
  assert.deepEqual(readdirSync(dir), []);
});

test("HEY-274: of two runs an old file holds of one ticket the newest is moved, and it is said", () => {
  const { open, path, said } = folder();
  const queue = queueOf("NBF-1", "NBF-2");
  const newer = { ...queue.entries[0]!, queuedAt: 99 };
  saveQueue(path, { ...queue, entries: [...queue.entries, newer] });
  assert.deepEqual(open().queue.entries, [queue.entries[1], newer]);
  assert.match(said[0] ?? "", /holds 1 older runs/);
});
