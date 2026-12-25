// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue in memory, and the script run on a fixture through a pipe
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { openQueueFiles } from "../queue-store/files.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

const FILES = ["lab:middleware/runtime/main.py"];
const SCRIPT = join(fileURLToPath(new URL("../../..", import.meta.url)), "scripts", "check-wait-state.ts");
const entry = (key: string, over: Record<string, unknown> = {}) => ({ ticket: { key }, phase: "queued", ...over }) as unknown as ViewEntry;
const parked = (key: string, waits: Record<string, unknown>[], over: Record<string, unknown> = {}) => entry(key, { phase: "running", working: { reason: "w", at: 1, waiting: true, waits }, ...over });

const DEADLOCK = [parked("A11-231", [{ kind: "ticket", key: "A11-229" }], { paths: FILES }), entry("A11-229", { paths: FILES })];
const HEALED = [entry("A11-231", { stoppedForBlocker: { at: 1, keys: ["A11-229"] }, paths: FILES }), entry("A11-229", { phase: "running", paths: FILES })];

const run = (entries: unknown) => spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify(entries), encoding: "utf8" });

test("HEY-274: the script reads a board's own `queue.json` whole, though its state is in the database beside it", () => {
  const path = join(tmpDir("wait-state-"), "queue.json");
  openQueueFiles({ path, max: 1, log: assert.fail }).save({ ...emptyQueue(1), entries: DEADLOCK as unknown as Queue["entries"] });
  const ran = spawnSync(process.execPath, [SCRIPT, path], { encoding: "utf8" });
  assert.deepEqual([ran.status, ran.stdout.includes("A11-231 is running and waits on ticket A11-229")], [1, true]);
});

test("A11-272: the script exits 1 naming the problems on the deadlock, and 0 on the healed board, whether it is given the queue's answer or its entries", () => {
  const failed = run({ entries: DEADLOCK });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /A11-231 is running and waits on ticket A11-229/);
  assert.match(failed.stdout, /Wait cycle A11-229 → A11-231 → A11-229/);
  for (const queue of [{ entries: HEALED }, HEALED]) {
    const clean = run(queue);
    assert.deepEqual([clean.status, clean.stdout.trim()], [0, "the waits are clean: 2 runs, none parked on a ticket wait, no wait cycle"]);
  }
});
