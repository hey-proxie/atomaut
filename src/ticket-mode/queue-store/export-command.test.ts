/** no-token: none -- the board's files in a temporary directory; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadQueue, saveQueue } from "./queue.ts";
import { exportQueue } from "./export-command.ts";
import { openQueueFiles } from "./files.ts";
import { queueOf } from "./queue-fixture.ts";
import { readQueueAt } from "./read.ts";

const QUEUE = { ...queueOf("NBF-1", "NBF-2"), ciBudget: 300 };

/** A state directory whose board saved QUEUE, and the path of its `queue.json`. */
function savedBoard() {
  const stateDirectory = temporaryDirectory("queue-export-");
  const path = join(stateDirectory, "tickets", "queue.json");
  const open = () => openQueueFiles({ path, max: 3, log: () => undefined });
  const files = open();
  files.save(QUEUE);
  return { settings: () => ({ stateDir: stateDirectory, max: 3 }), path, files, open };
}

test("HEY-274: the export writes the whole queue where an older release reads it, and the next start of this one takes it in again", () => {
  const { settings, path, open } = savedBoard();
  assert.deepEqual(exportQueue({ settings, isRunning: () => false }), { code: 0, out: `${path} holds the whole queue again: an older release can start on it` });
  assert.deepEqual(loadQueue(path, 9), QUEUE);
  const since = { ...QUEUE, ciBudget: 7 };
  saveQueue(path, since);
  assert.deepEqual(open().queue, since, "with what that release saved");
  assert.equal(readdirSync(dirname(path)).filter((name) => /^board\..+\.db$/.test(name)).length, 1, "the database before it is set aside");
});

test("HEY-274: an export made beside a board that still runs is taken back by that board's next save", () => {
  const { settings, path, files, open } = savedBoard();
  exportQueue({ settings, isRunning: () => false });
  const since = { ...QUEUE, ciBudget: 7 };
  files.save(since);
  assert.deepEqual([open().queue, readQueueAt(path, 3)], [since, since]);
});

test("HEY-274: an export leaves the CI totals out, which an older release would add its own reading to, and a second one leaves what that release saved", () => {
  const { settings, path, files } = savedBoard();
  const figures = { pushes: 1, jobs: 1, weighted: 1 };
  const total = { runs: { 1: { attempt: 1, through: 1 } }, heads: ["a"], since: 1, newer: { since: 0, weighted: 0 }, ticket: figures, run: figures };
  files.save({ ...QUEUE, ciSpend: { "NBF-1": { runs: {}, readAt: 1, total } } });
  exportQueue({ settings, isRunning: () => false });
  assert.deepEqual(loadQueue(path, 9).ciSpend, { "NBF-1": { runs: {}, readAt: 1 } });
  saveQueue(path, { ...QUEUE, ciBudget: 7 });
  assert.match(exportQueue({ settings, isRunning: () => false }).out, /nothing to export/);
  assert.equal(loadQueue(path, 9).ciBudget, 7);
});

test("HEY-274: the export refuses while the instance runs, and says why it could not read a queue; neither writes", () => {
  const { settings, path } = savedBoard();
  const before = readFileSync(path, "utf8");
  assert.match(exportQueue({ settings, isRunning: () => true }).out, /atomaut stop instance/);
  assert.equal(readFileSync(path, "utf8"), before);
  const broken = temporaryDirectory("queue-export-broken-");
  mkdirSync(join(broken, "tickets"));
  writeFileSync(join(broken, "tickets", "queue.json"), "{");
  assert.equal(exportQueue({ settings: () => ({ stateDir: broken, max: 3 }), isRunning: () => false }).code, 1);
  assert.equal(readFileSync(join(broken, "tickets", "queue.json"), "utf8"), "{");
});
