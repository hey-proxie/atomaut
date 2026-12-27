import assert from "node:assert/strict";
import { once } from "node:events";
import { statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Worker } from "node:worker_threads";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QueueDatabase, startBackgroundCheckpoints } from "./database.ts";

test("HEY-490: a database the board holds is checkpointed by a thread of its own, which ends when the database is closed", { timeout: 10_000 }, async () => {
  const path = join(temporaryDirectory("checkpoint-thread-"), "board.db");
  QueueDatabase.make(path, { max: 1, paused: false, entries: [] }, () => undefined).close();
  const before = statSync(path).size;
  const started = once(process, "worker");
  startBackgroundCheckpoints(() => undefined);
  const database = QueueDatabase.open(path);
  const [thread] = (await started) as [Worker];
  const ended = once(thread, "exit");
  database.close();
  await ended;
  assert.equal(statSync(path).size, before);
});
