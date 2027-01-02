/**
 * HEY-675: the board reads and writes the triage record off its own thread.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QueueDatabase } from "./database.ts";
import { emptyQueue } from "./queue.ts";
import { record } from "./triage-record.ts";

test("each call answers what the record holds, and one that throws there throws here", async () => {
  const directory = temporaryDirectory("triage-record-");
  const place = { stateDir: directory };
  mkdirSync(join(directory, "tickets"));
  const run = { at: 1, state: "running", due: "idle", notes: 1 } as const;
  await assert.rejects(record.recordTriage(place, run), /was not recorded/);
  assert.equal(await record.triageRecord(place), null);
  QueueDatabase.make(join(directory, "tickets", "board.db"), emptyQueue(2), () => {}).close();
  await record.recordTriage(place, run);
  assert.equal(await record.interruptRuns(place, 5), 1);
  await record.dropVerdicts(place, ["none"]);
  assert.deepEqual(await record.triageRecord(place), { lastRun: { ...run, state: "interrupted", endedAt: 5 }, lastDone: null, verdicts: [], filings: [] });
});
