import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import type { Part } from "./load.types.ts";
import { childrenOf, heldMemory, loadBetween, loadReport, writtenIn } from "./load-program.ts";

const part = (name: string, written: number): Part => ({ name, written, memory: 10_000_000 });

test("a write on a stacked device is counted once, on the disk under it", () => {
  const ioStat = "252:0 rbytes=5 wbytes=1000 rios=1 wios=1\n259:0 rbytes=5 wbytes=1000 rios=1 wios=1\n";
  assert.equal(writtenIn(ioStat, (device) => device === "252:0"), 1000);
  assert.equal(writtenIn("", () => false), 0);
});

test("reclaimable file pages are not memory the stack holds", () => {
  assert.equal(heldMemory(1000, "anon 100\ninactive_file 400\n"), 600);
});

test("the report adds the parts' write rates and says whether they are under 0.1 MB/s", () => {
  const under = loadReport(loadBetween([part("a", 0), part("b", 0)], [part("a", 4_000_000), part("b", 1_000_000)], 100), "");
  assert.match(under, /wrote 0\.0500 MB\/s, under the 0\.1 MB\/s limit, and holds 20 MB/);
  const over = loadReport(loadBetween([part("a", 0)], [part("a", 20_000_000)], 100), "");
  assert.match(over, /wrote 0\.2000 MB\/s, NOT under/);
});

test("a part that restarted or is gone refuses the reading instead of counting as quiet", () => {
  assert.throws(() => loadBetween([part("a", 500)], [part("a", 100)], 60), /a was restarted/);
  assert.throws(() => loadBetween([part("a", 500)], [], 60), /a was restarted/);
});

test("a child started by another thread is still this process's child", { skip: process.platform !== "linux" }, async () => {
  const source = `const { spawn } = require("node:child_process"); const { parentPort } = require("node:worker_threads");
    const child = spawn("sleep", ["30"]); parentPort.postMessage(child.pid); parentPort.once("message", () => child.kill());`;
  const worker = new Worker(source, { eval: true });
  const [pid] = await once(worker, "message");
  assert.ok(childrenOf(process.pid).includes(pid as number));
  worker.postMessage("stop");
  await once(worker, "exit");
});
