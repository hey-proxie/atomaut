/**
 * HEY-676, on a real host and as a normal user: two runs' scopes made by the real code, with busy shells moved by the worker's script, all pinned to 2 CPUs. A stand-in of an agent in one waits far less than it does
 * with everything in one scope per run, the commands still use what their quotas allow, and a command that outgrows its limit is killed in the bare scope.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { bareCommand, BUSY, holdToLimits, madeRun, standInCommand, start, stopSlice, waitsOf } from "../../../scripts/trials/agent-wait.ts";
import { present } from "../../lib/present.ts";
import { whyNoScopes } from "../jobserver/lease.host.test.support.ts";
import type { Arrangement } from "./bare-scope.host.e2e.types.ts";

const SECONDS = 5;
const MB = 1024 ** 2;

/** The first two CPUs this process may run on, as `taskset` takes them, or null when it has only one. */
function twoCpus(): string | null {
  const allowed = /^Cpus_allowed_list:\s*(\S+)$/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1] ?? "";
  const cpus = allowed.split(",").flatMap((range) => {
    const [from, to = from] = range.split("-").map(Number);
    return Array.from({ length: to - from + 1 }, (_, at) => from + at);
  });
  return cpus.length < 2 ? null : cpus.slice(0, 2).join(",");
}

const skip = whyNoScopes() || (twoCpus() === null && "this process may run on one CPU only");
const options = { skip, timeout: 180_000 };

/** Two runs of the `arrangement` in a slice of the test of `context`'s own, each with 4 busy bare commands, held to the board's limits on a full host. */
async function busyRuns(context: TestContext, { asBefore }: Arrangement) {
  const slice = `atomaut-barescopetest${process.pid}${asBefore ? "before" : "now"}.slice`;
  context.after(() => stopSlice(slice));
  const cpus = present(twoCpus(), "two CPUs");
  const runs = [await madeRun({ slice, cpus, name: "a", asBefore }), await madeRun({ slice, cpus, name: "b", asBefore })];
  for (const run of runs) start(run, ...Array<string>(4).fill(bareCommand(BUSY)));
  await holdToLimits(runs);
  await sleep(1000);
  return { slice, runs };
}

/** What the scheduler counts the stand-in of an agent in the first of the busy runs of the `arrangement` as waiting. */
async function standInWait(context: TestContext, arrangement: Arrangement) {
  const { slice, runs } = await busyRuns(context, arrangement);
  start(runs[0], standInCommand(SECONDS));
  const waits = await waitsOf(runs[0], SECONDS);
  await stopSlice(slice);
  context.diagnostic(`${arrangement.asBefore ? "as before" : "now"}: ${JSON.stringify(waits)}`);
  return waits.scheduledPerSecond;
}

test("HEY-676: the agent waits at most a quarter as long for a CPU as with its commands in its run's scope", options, async (context) => {
  const before = await standInWait(context, { asBefore: true });
  const now = await standInWait(context, { asBefore: false });
  assert.ok(now <= before / 4, `${now} ms a second now, ${before} ms before`);
});

/** The µs of CPU the cgroup at `directory` has used. */
const used = (directory: string): number => Number(/^usage_usec (\d+)$/m.exec(readFileSync(join(directory, "cpu.stat"), "utf8"))?.[1]);

test("HEY-676: with the agent idle, the bare commands use at least 90% of what their quotas allow on those CPUs", options, async (context) => {
  const { runs } = await busyRuns(context, { asBefore: false });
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
  const run = await madeRun({ slice, cpus: present(twoCpus(), "two CPUs"), name: "kill" });
  const bare = present(run.bare, "a bare scope");
  assert.equal(readFileSync(join(bare, "memory.max"), "utf8").trim(), String(4 * 1024 * MB));
  writeFileSync(join(bare, "memory.max"), String(200 * MB));
  writeFileSync(join(bare, "memory.swap.max"), "0");
  start(run, `${bareCommand(`exec "${process.execPath}" -e "Buffer.alloc(${400 * MB}, 1)"`)}; echo "ended $?"`);
  for (const end = Date.now() + 30_000; !run.said().includes("ended "); await sleep(100)) assert.ok(Date.now() < end, "the command ends");
  assert.match(run.said(), /^ended 137$/m);
  assert.equal(run.shell.exitCode, null);
});
