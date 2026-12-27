import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import type { Worker } from "node:worker_threads";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QueueDatabase, startBackgroundCheckpoints } from "./database.ts";

const QUEUE = { max: 1, paused: false, entries: [] };

test("HEY-490: a database the board holds is checkpointed by a thread of its own, which ends when the database is closed", { timeout: 15_000 }, async () => {
  const path = join(temporaryDirectory("checkpoint-thread-"), "board.db");
  QueueDatabase.make(path, QUEUE, () => undefined).close();
  const started = once(process, "worker");
  startBackgroundCheckpoints(() => undefined);
  const database = QueueDatabase.open(path);
  const [thread] = (await started) as [Worker];
  const before = readFileSync(path);
  database.write(QUEUE, { ...QUEUE, max: 7 });
  assert.deepEqual(readFileSync(path), before, "the commit is in the log alone, SQLite's own checkpoint being off");
  await changed(path, before);
  const ended = once(thread, "exit");
  database.close();
  await ended;
});

/** Waits until the file at `path` no longer holds `before`; the test's own bound ends a wait that never does. */
async function changed(path: string, before: Buffer): Promise<void> {
  while (readFileSync(path).equals(before)) await wait(100);
}
