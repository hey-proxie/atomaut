import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import type { Worker } from "node:worker_threads";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QueueDatabase, startBackgroundCheckpoints } from "./database.ts";
import { openQueueFiles } from "./files.ts";
import { recordRun } from "./operator-runs.ts";
import { emptyQueue } from "./queue.ts";

const QUEUE = { max: 1, paused: false, entries: [] };

test("HEY-490: a database the board holds is checkpointed by a thread of its own, which ends when the database is closed", { timeout: 15_000 }, async () => {
  const path = join(temporaryDirectory("checkpoint-thread-"), "board.db");
  await QueueDatabase.make(path, QUEUE, () => undefined).closeWithThread();
  const started = once(process, "worker");
  startBackgroundCheckpoints(() => undefined, 1);
  const database = QueueDatabase.open(path);
  const [thread] = (await started) as [Worker];
  const before = readFileSync(path);
  database.write(QUEUE, { ...QUEUE, max: 7 });
  assert.deepEqual(readFileSync(path), before, "the commit is in the log alone, SQLite's own checkpoint being off");
  await changed(path, before);
  const ended = once(thread, "exit");
  await database.closeWithThread();
  await ended;
});

/** The count of times the log at `path` was started again from its beginning: bytes 12 to 15 of its header. */
const restarts = (path: string): number => readFileSync(`${path}-wal`).readUInt32BE(12);

/** A board database held with a checkpoint thread of `limit` pages, its thread, and the database file as it was made. */
async function held(limit?: number) {
  const path = join(temporaryDirectory("checkpoint-thread-"), "board.db");
  await QueueDatabase.make(path, QUEUE, () => undefined).closeWithThread();
  const started = once(process, "worker");
  startBackgroundCheckpoints(() => undefined, limit);
  const database = QueueDatabase.open(path);
  const [thread] = (await started) as [Worker];
  return { path, database, thread, before: readFileSync(path) };
}

test("HEY-512: under the limit the thread neither copies the log nor lets a commit start it again", { timeout: 15_000 }, async () => {
  const made = await held(1000);
  made.database.write(QUEUE, { ...QUEUE, max: 2 });
  const count = restarts(made.path);
  for (let max = 3; max < 9; max += 1) {
    await wait(500);
    made.database.write(QUEUE, { ...QUEUE, max });
  }
  assert.deepEqual(readFileSync(made.path), made.before);
  assert.equal(restarts(made.path), count);
  await made.database.closeWithThread();
});

test("HEY-512: at the limit the thread checkpoints the log", { timeout: 15_000 }, async () => {
  const made = await held(3);
  for (let max = 2; max < 6; max += 1) made.database.write(QUEUE, { ...QUEUE, max });
  await changed(made.path, made.before);
  assert.equal(readFileSync(made.path).equals(made.before), false);
  await made.database.closeWithThread();
});

test("HEY-512: a board that states no limit checkpoints only a log of 16,384 pages", { timeout: 15_000 }, async () => {
  const made = await held();
  made.database.write(QUEUE, { ...QUEUE, max: 2 });
  await wait(2500);
  assert.equal(readFileSync(made.path).equals(made.before), true);
  await made.database.closeWithThread();
});

test("HEY-512: the operator's own connection leaves a long log to the thread", { timeout: 15_000 }, async () => {
  const stateDirectory = temporaryDirectory("checkpoint-thread-");
  mkdirSync(join(stateDirectory, "tickets"));
  const path = join(stateDirectory, "tickets", "board.db");
  await QueueDatabase.make(path, QUEUE, () => undefined).closeWithThread();
  startBackgroundCheckpoints(() => undefined);
  const database = QueueDatabase.open(path);
  database.write(QUEUE, { ...QUEUE, ciSpend: { long: "x".repeat(5_000_000) } } as unknown as typeof QUEUE);
  const before = readFileSync(path);
  recordRun({ stateDir: stateDirectory, log: () => undefined }, { at: 1, model: "haiku", offered: [], routed: [], actions: [], refused: [], state: "ok", costUsd: 0 });
  assert.equal(readFileSync(path).equals(before), true);
  await database.closeWithThread();
});

test("HEY-544: a close with the thread resolves only once the thread has exited, and leaves the database file alone", { timeout: 15_000 }, async () => {
  const made = await held(3);
  made.database.write(QUEUE, { ...QUEUE, max: 2 });
  let hasExited = false;
  made.thread.once("exit", () => { hasExited = true; });
  await made.database.closeWithThread();
  assert.equal(hasExited, true);
  assert.deepEqual(readdirSync(dirname(made.path)), ["board.db"]);
});

test("HEY-544: a close with the thread resolves when there is no exit left to wait for", { timeout: 15_000 }, async () => {
  const made = await held(3);
  await made.thread.terminate();
  await assert.doesNotReject(made.database.closeWithThread());
  await assert.doesNotReject(QueueDatabase.openAlone(made.path).closeWithThread());
});

test("HEY-544: a load that sets an exported database aside starts one thread, the new database's", { timeout: 15_000 }, async () => {
  const directory = temporaryDirectory("checkpoint-thread-");
  const path = join(directory, "queue.json");
  startBackgroundCheckpoints(() => undefined);
  const exported = QueueDatabase.make(join(directory, "board.db"), emptyQueue(1), () => undefined);
  exported.exportTo((queue) => writeFileSync(path, JSON.stringify(queue)));
  await exported.closeWithThread();
  let threads = 0;
  const count = (): void => { threads += 1; };
  process.on("worker", count);
  const files = openQueueFiles({ path, max: 1, log: () => undefined });
  await wait(0);
  process.off("worker", count);
  await files.close();
  assert.equal(threads, 1);
  assert.deepEqual(readdirSync(directory).filter((name) => /-(?:wal|shm)$/.test(name)), []);
});

/** Waits until the file at `path` no longer holds `before`; the test's own bound ends a wait that never does. */
async function changed(path: string, before: Buffer): Promise<void> {
  while (readFileSync(path).equals(before)) await wait(100);
}
