/**
 * HEY-676, on a real host and as a normal user: two runs' scopes made by the real code, with busy shells moved by the worker's script, all pinned to 2 CPUs. A stand-in of an agent in one waits far less than it does
 * with everything in one scope per run, the commands still use what their quotas allow, and a command that outgrows its limit is killed in the bare scope.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { Run } from "../../../scripts/trials/agent-wait.types.ts";
import { bareCommand, BUSY, holdToLimits, madeRun, standInCommand, start, stopSlice, waitsOf } from "../../../scripts/trials/agent-wait-program.ts";
import { present } from "../../lib/present.ts";
import { whyNoScopes } from "../jobserver/lease.host.test.support.ts";
import type { Arrangement } from "./bare-scope.host.e2e.types.ts";

const SECONDS = 5;
const MB = 1024 ** 2;

const skip = whyNoScopes() || (availableParallelism() < 2 && "this process may run on one CPU only");
const options = { skip, timeout: 180_000 };


/** What, in the test of `context`, the scheduler counts the stand-in of an agent in the first of the busy runs of the `arrangement` as waiting. */
async function standInWait(context: TestContext, arrangement: Arrangement) {
  const { slice, runs } = await busyRuns(context, arrangement);
  start(runs[0], standInCommand(SECONDS));
  const waits = await waitsOf(runs[0], SECONDS);
  await stopSlice(slice);
  context.diagnostic(`${arrangement.isAsBefore ? "as before" : "now"}: ${JSON.stringify(waits)}`);
  return waits.scheduledPerSecond;
}

/** Two runs, made as before HEY-676 when `isAsBefore`, in a slice of the test of `context`'s own, each with 4 busy bare commands, held to the board's limits on a full host. */
async function busyRuns(context: TestContext, { isAsBefore }: Arrangement) {
  const slice = `atomaut-barescopetest${process.pid}${isAsBefore ? "before" : "now"}.slice`;
  context.after(() => stopSlice(slice));
  const cpus = twoCpus();
  const runs = [await madeRun({ slice, cpus, name: "a", isAsBefore }), await madeRun({ slice, cpus, name: "b", isAsBefore })];
  for (const run of runs) start(run, ...Array.from({ length: 4 }, () => bareCommand(BUSY)));
  await holdToLimits(runs);
  await sleep(1000);
  return { slice, runs };
}

/** The first two CPUs this process may run on, as `taskset` takes them. */
function twoCpus(): string {
  const allowed = /^Cpus_allowed_list:\s*(\S+)$/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1] ?? "";
  const cpus = allowed.split(",").flatMap((range) => cpusIn(range));
  return cpus.slice(0, 2).join(",");
}

/** The CPUs of a `range` of a CPU list, such as `4-7` or `9`. PURE. */
function cpusIn(range: string): number[] {
  const [from, to = from] = range.split("-", 2).map(Number);
  return Array.from({ length: to - from + 1 }, (_, at) => from + at);
}

test("HEY-676: the agent waits at most a quarter as long for a CPU as with its commands in its run's scope", options, async (context) => {
  const before = await standInWait(context, { isAsBefore: true });
  const now = await standInWait(context, { isAsBefore: false });
  assert.ok(now <= before / 4, `${now} ms a second now, ${before} ms before`);
});

/** The µs of CPU the cgroup at `directory` has used. */
function used(directory: string): number {
  const stat = readFileSync(join(directory, "cpu.stat"), "utf8");
  return Number(/^usage_usec (\d+)$/m.exec(stat)?.[1]);
}

test("HEY-676: with the agent idle, the bare commands use at least 90% of what their quotas allow on those CPUs", options, async (context) => {
  const { runs } = await busyRuns(context, { isAsBefore: false });
  const bare = runs.map((run) => present(run.bare, "a bare scope"));
  const usedTogether = () => bare.reduce((sum, directory) => sum + used(directory), 0);
  const [began, before] = [Date.now(), usedTogether()];
  await sleep(SECONDS * 1000);
  const cores = (usedTogether() - before) / 1000 / (Date.now() - began);
  assert.ok(cores >= 0.9 * 2, `${cores} cores of the 2 allowed`);
});

test("HEY-676: a bare command that outgrows the bare scope's limit is killed with 137, and the run's shell lives", options, async (context) => {
  const slice = `atomaut-barescopetest${process.pid}kill.slice`;
  context.after(() => stopSlice(slice));
  const run = await madeRun({ slice, cpus: twoCpus(), name: "kill" });
  const bare = present(run.bare, "a bare scope");
  assert.equal(readFileSync(join(bare, "memory.max"), "utf8").trim(), String(4 * 1024 * MB));
  writeFileSync(join(bare, "memory.max"), String(200 * MB));
  writeFileSync(join(bare, "memory.swap.max"), "0");
  start(run, `${bareCommand(`exec "${process.execPath}" -e "Buffer.alloc(${400 * MB}, 1)"`)}; echo "ended $?"`);
  await untilEnded(run);
  assert.match(run.said(), /^ended 137$/m);
  assert.equal(run.shell.exitCode, null);
});

/** Wait until the command of `run` has said how it ended, for no longer than 30 s. */
async function untilEnded(run: Run): Promise<void> {
  const end = Date.now() + 30_000;
  while (!run.said().includes("ended ")) {
    assert.ok(Date.now() < end, "the command ends");
    await sleep(100);
  }
}
