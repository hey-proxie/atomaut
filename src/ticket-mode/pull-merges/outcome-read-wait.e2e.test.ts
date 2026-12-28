/** HEY-512: the board's thread does not wait for a read of an outcome file. The file is a FIFO, so the read really waits in the system until another thread opens it to write. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { mergedFields } from "../queue/run-log.ts";
import { board, COMMIT, pullUrl, T0 } from "./fixture.ts";
import { syncPullMerges } from "./sweep.ts";

const DELAY_MS = 2000;

const WRITER = `const { workerData } = require("node:worker_threads");
setTimeout(() => require("node:fs").writeFileSync(workerData.path, workerData.text), workerData.delay);`;

test("HEY-512: a read that takes 2 s does not delay a timer of the same thread", { timeout: 30_000 }, async () => {
  const merged = { at: T0, kind: "merged" as const, url: pullUrl(100), ...mergedFields({ commit: COMMIT, mergedAt: null }) };
  const made = board([{ key: "A-1", pulls: [100], states: { 100: "merged" } }], { runLog: { "A-1": [merged] } });
  const path = made.outcomePath("A-1");
  rmSync(path);
  execFileSync("mkfifo", [path]);
  let last = performance.now();
  let longest = 0;
  const tick = (): void => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const timer = setInterval(tick, 20);
  const writer = new Worker(WRITER, { eval: true, workerData: { path, text: JSON.stringify({ kind: "ready-pr" }), delay: DELAY_MS } });
  const began = performance.now();
  await syncPullMerges(made.ctx);
  clearInterval(timer);
  tick();
  await writer.terminate();
  assert.ok(performance.now() - began >= DELAY_MS - 100, "the pass waited for the read");
  assert.ok(longest < 500, `the timer had a gap of ${Math.round(longest)} ms`);
});
