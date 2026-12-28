/** HEY-439: which limit a killed run is said to have reached */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { UnitControl } from "../ticket-mode/jobserver/index.types.ts";
import { clearScope, limitedRun, scopeProperties, scopeStop } from "./limited-run.ts";

const ended = (result: string, peak: number): UnitControl => ({
  systemctl: async (commandArguments) => (commandArguments[0] === "show" ? `ActiveState=failed\nResult=${result}\nMemoryPeak=${peak}\nMemoryMax=1000\n` : ""),
});

test("HEY-439: a scope is held to its memory with no swap, is killed at once when its time ends, and has no time when none is given", () => {
  const properties = scopeProperties({ memoryBytes: 1000, timeLimitMs: 12_345 });
  assert.deepEqual(properties.filter((each) => each !== "-p"), ["MemoryMax=1000", "MemorySwapMax=0", "OOMPolicy=kill", "CPUWeight=25", "KillSignal=SIGKILL", "RuntimeMaxSec=12.345"]);
  assert.ok(scopeProperties({ memoryBytes: 1000, timeLimitMs: null }).every((each) => !each.startsWith("RuntimeMaxSec")));
});

test("HEY-439: a time out is its time limit, a kill at the cap its memory limit, and a kernel kill below the cap the host's", async () => {
  assert.equal(await scopeStop(ended("timeout", 1), "a.scope"), "time");
  assert.equal(await scopeStop(ended("oom-kill", 999), "a.scope"), "memory");
  assert.equal(await scopeStop(ended("oom-kill", 500), "a.scope"), "host");
  assert.equal(await scopeStop(ended("success", 999), "a.scope"), "host");
});

test("HEY-439: a scope is killed and then forgotten by its own name, however its run ended", async () => {
  const asked: string[][] = [];
  const control = { systemctl: async (commandArguments: readonly string[]) => {
    asked.push([...commandArguments]);
    return "ActiveState=failed\n";
  } };
  await clearScope(control, "atomaut-break-check-1-2.scope");
  assert.deepEqual(asked.map(([verb]) => verb), ["kill", "show", "reset-failed"]);
  assert.deepEqual(asked[2], ["reset-failed", "atomaut-break-check-1-2.scope"]);
});

test("HEY-501: a copy's scope is held to its CPU quota and yields a busy core", () => {
  const properties = scopeProperties({ memoryBytes: 1000, timeLimitMs: null, quotaPercent: 250 });
  assert.deepEqual(properties.slice(properties.indexOf("CPUWeight=25") - 1, properties.indexOf("KillSignal=SIGKILL") - 1), ["-p", "CPUWeight=25", "-p", "CPUQuota=250%"]);
  assert.ok(scopeProperties({ memoryBytes: 1000, timeLimitMs: null }).every((each) => !each.startsWith("CPUQuota")));
});

test("a run that could not start is left alone by a later abort: there is no process to kill", async () => {
  const asked: string[] = [];
  const control = { systemctl: async ([verb]: readonly string[]) => {
    asked.push(verb);
    return "";
  } };
  const board = new AbortController();
  const run = { command: ["true"], cwd: "/no-such-folder", environment: {}, isCaptured: false, memoryBytes: 1000, timeLimitMs: null, signal: board.signal, scope: "a.scope", control };
  await assert.rejects(limitedRun(run), { code: "ENOENT" });
  board.abort();
  assert.deepEqual(asked, []);
});
