/** no-token: none -- the board's files in a temporary directory; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { loadQueue } from "../queue.ts";
import { exportQueue } from "./export-command.ts";
import { openQueueFiles } from "./files.ts";
import { queueOf } from "./queue-fixture.ts";

const QUEUE = { ...queueOf("NBF-1", "NBF-2"), ciBudget: 300 };

/** A state directory whose board saved QUEUE, and the path of its `queue.json`. */
function savedBoard() {
  const stateDir = tmpDir("queue-export-");
  const path = join(stateDir, "tickets", "queue.json");
  const open = () => openQueueFiles({ path, max: 3, log: () => undefined });
  open().save(QUEUE);
  return { settings: () => ({ stateDir, max: 3 }), path, open };
}

test("HEY-274: the export writes the whole queue where an older release reads it, and the next start of this one takes it in again", () => {
  const { settings, path, open } = savedBoard();
  assert.deepEqual(exportQueue({ settings, isRunning: () => false }), { code: 0, out: `${path} holds the whole queue again, 2 runs: an older release can start on it` });
  assert.deepEqual(loadQueue(path, 9), QUEUE);
  assert.deepEqual(open().queue, QUEUE);
});

test("HEY-274: the export refuses while the instance runs, and says why it could not read a queue; neither writes", () => {
  const { settings, path } = savedBoard();
  const before = readFileSync(path, "utf8");
  assert.match(exportQueue({ settings, isRunning: () => true }).out, /atomaut stop instance/);
  assert.equal(readFileSync(path, "utf8"), before);
  const broken = tmpDir("queue-export-broken-");
  mkdirSync(join(broken, "tickets"));
  writeFileSync(join(broken, "tickets", "queue.json"), "{");
  assert.equal(exportQueue({ settings: () => ({ stateDir: broken, max: 3 }), isRunning: () => false }).code, 1);
  assert.equal(readFileSync(join(broken, "tickets", "queue.json"), "utf8"), "{");
});
