/**
 * HEY-477, ON THE HOST: 16 busy processes under a budget of 1, in a command's scope or as a bare command in a run's scope, leave booked work its cores. HEY-501: 16 under a lease of 2 use 2 and more once it grows, and
 * a scope with a low weight yields. Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user
 * systemd bus and at least 8 CPUs.
 *
 * THE PROCESSES TOUCH NO REAL RUN: their scopes are in a slice of the test's own, outside the runs' slice, and the sample reads that slice alone. Each ends by itself.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { present } from "../../lib/present.ts";
import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { SERVICE_UNITS_ENV } from "../../plugins/programs/service-manager-under-tests.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { liveSampleSeams, takeSample } from "../host-pressure/sample.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import type { Lease } from "../jobserver/index.types.ts";
import { isUnitLoaded, liveScopeSeams } from "../run-scope/live.ts";
import { CpuLimits } from "./apply.ts";
import type { BusyScope, Hog, Used } from "./limits.host.types.ts";

/** What the test's own units begin with: the live scope seams read them, which the guard on the service manager refuses a test otherwise (HEY-373). */
const OWN_UNITS = "agent-org-run-HOSTTEST";
process.env[SERVICE_UNITS_ENV] = OWN_UNITS;

const SECONDS = 8;
const HOG = 16;
const BOOKED_JOBS = 3;
const MIN_CPUS = 8;
const RUN_UNIT = "agent-org-run-HOSTTEST_477";
Object.assign(process.env, withSessionBus(process.env));

const TEST = { skip: whyNot(), timeout: 60_000 };

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and busy processes: set ATOMAUT_HOST_TESTS=1 to run it";
  if (cpus().length < MIN_CPUS) return `it needs at least ${MIN_CPUS} CPUs, and this machine has ${cpus().length}`;
  return hasUserBus() ? false : "this machine has no user bus that busctl reaches";
}

function hasUserBus(): boolean {
  try {
    execFileSync("busctl", ["--user", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("HEY-477: 16 busy processes in a command's scope under a budget of 1 leave the booked work its cores", TEST, async (context) => {
  const alone = await baseline(context);
  const used = await together(context, { unit: `${RUN_UNIT}-cmd-${Date.now()}2.scope`, properties: ["-p", "CPUQuota=100%"] });
  assertHeld(context, alone, used);
});

test("HEY-477: 16 busy processes of a bare command in a run's scope, limited by the board, leave the booked work its cores", TEST, async (context) => {
  const alone = await baseline(context);
  const used = await together(context, { unit: `${RUN_UNIT}-${Date.now()}.scope`, hold: holdBooked });
  assertHeld(context, alone, used);
});

test("HEY-477: the control, 16 busy processes with no limit, take more than 2 cores", TEST, async (context) => {
  const alone = await baseline(context);
  const used = await together(context, { unit: `${RUN_UNIT}-${Date.now()}.scope` });
  figures(context, alone, used);
  assert.ok(used.hog > 2, `the 16 processes used ${used.hog} cores`);
});

test("HEY-477: a live scope's cpu.max follows a lease that grows and one that shrinks", TEST, async (context) => {
  const slice = ownSlice(context);
  const scope = `${RUN_UNIT}-cmd-${Date.now()}3.scope`;
  const directory = await directoryOf(busy({ slice, unit: scope, count: 1 }), slice);
  const quotas = await Array.fromAsync([2, 5, 1], (jobs) => quotaAfter(directory, lease(scope, jobs)));
  assert.deepEqual(quotas, ["200000 100000", "500000 100000", "100000 100000"]);
});

test("HEY-477: in a scope with a quota of one core, the host's cores are still read", TEST, (context) => {
  const sampleModule = pathToFileURL(join(import.meta.dirname, "../host-pressure/sample.ts")).href;
  const code = `const { liveSampleSeams } = await import(${JSON.stringify(sampleModule)}); const { availableParallelism } = await import("node:os"); console.log(availableParallelism(), liveSampleSeams().cores());`;
  const slice = `--slice=${ownSlice(context)}`;
  const said = execFileSync("systemd-run", ["--user", "--scope", "--quiet", slice, "-p", "CPUQuota=100%", "--", process.execPath, "--input-type=module", "-e", code], { encoding: "utf8" });
  assert.equal(said.trim(), `1 ${cpus().length}`);
});

test("HEY-501: 16 busy processes under a lease of 2 use at most 2 cores, and more once the lease grows", TEST, async (context) => {
  const slice = ownSlice(context);
  const scope = `${RUN_UNIT}-cmd-${Date.now()}4.scope`;
  const directory = await directoryOf(busy({ slice, unit: scope, count: HOG }), slice);
  const [held = 0, grown = 0] = await Array.fromAsync([2, 5], async (jobs) => {
    await quotaAfter(directory, lease(scope, jobs));
    await sleep(500);
    const [cores = 0] = await coresOver([directory], 3000);
    return cores;
  });
  context.diagnostic(`16 busy processes used ${held.toFixed(2)} cores under a lease of 2, and ${grown.toFixed(2)} under one of 5`);
  assert.ok(held <= 2.2, `under a lease of 2 they used ${held} cores`);
  assert.ok(grown > 3, `under a lease of 5 they used ${grown} cores`);
});

test("HEY-501: on the same 2 CPUs, processes in a scope of weight 25 yield to those in one of weight 100", TEST, async (context) => {
  const slice = ownSlice(context);
  const groups = [{ unit: `${RUN_UNIT}-cmd-${Date.now()}5.scope`, properties: ["-p", "CPUWeight=25"] }, { unit: `${RUN_UNIT}-cmd-${Date.now()}6.scope`, properties: [] }];
  const directories = await Promise.all(groups.map((group) => directoryOf(busy({ ...group, slice, count: 4, cpus: "0,1" }), slice)));
  await sleep(500);
  const [low = 0, usual = 0] = await coresOver(directories, 4000);
  context.diagnostic(`weight 25 used ${low.toFixed(2)} cores, weight 100 ${usual.toFixed(2)}`);
  assert.ok(usual >= 0.7 * (low + usual), `weight 100 used ${usual} of ${low + usual} cores`);
});

/** Write the board's limits beside the booked work's lease in the scope `booked`, over the slice at `directory`. */
const holdBooked = (directory: string, booked: string): Promise<void> => boardLimits(directory, [lease(booked, BOOKED_JOBS)]);

/** The cores the booked work uses alone, its slice stopped with the test of `context`. */
async function baseline(context: TestContext): Promise<number> {
  const used = await together(context);
  return used.booked;
}

/** The cores the booked work and, when there is a `hog`, the 16 processes beside it use, in a slice stopped with the test of `context`. */
async function together(context: TestContext, hog?: Hog): Promise<Used> {
  const slice = ownSlice(context);
  const booked = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const scopes: BusyScope[] = [{ slice, unit: booked, count: BOOKED_JOBS, properties: ["-p", `CPUQuota=${BOOKED_JOBS * 100}%`] }];
  if (hog !== undefined) scopes.push({ slice, unit: hog.unit, count: HOG, ...(hog.properties !== undefined && { properties: hog.properties }) });
  const directories = await Promise.all(scopes.map((scope) => directoryOf(busy(scope), slice)));
  await hog?.hold?.(join(directories[0], ".."), booked);
  await sleep(500);
  const [first = 0, second = 0] = await coresOver(directories, (SECONDS - 3) * 1000);
  return { booked: first, hog: second };
}

/** The slice of one test, stopped when the test of `context` ends. */
function ownSlice(context: TestContext): string {
  const slice = `agent-org-hosttest477-${process.pid}-${Date.now()}.slice`;
  context.after(() => void execFileSync("systemctl", ["--user", "stop", slice]));
  return slice;
}

/** `count` processes that spin, in the scope `unit` of `slice` with its `properties`, on the CPUs `pinned` names, if any. */
function busy({ slice, unit, count, properties = [], cpus: pinned }: BusyScope): ChildProcess {
  const script = `for i in $(seq ${count}); do timeout ${SECONDS} sh -c 'while :; do :; done' & done; wait`;
  const shell = [...(pinned === undefined ? [] : ["taskset", "-c", pinned]), "sh", "-c", script];
  return spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, ...properties, "--", ...shell], { stdio: "ignore" });
}

/** The cgroup directory of the scope the process of `child` is in, once it is in one of `slice`. */
async function directoryOf(child: ChildProcess, slice: string): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (!groupOf(child).includes(`/${slice}/`)) await pauseBefore(deadline);
  return join("/sys/fs/cgroup", groupOf(child));
}

/** Wait a moment, unless the `deadline` has passed. */
async function pauseBefore(deadline: number): Promise<void> {
  assert.ok(Date.now() < deadline, "the processes are not in their slice");
  await sleep(50);
}

/** The cgroup of the process of `child`. */
function groupOf(child: ChildProcess): string {
  const text = readFileSync(`/proc/${child.pid}/cgroup`, "utf8");
  return /^0::(.*)$/m.exec(text)?.[1] ?? "";
}

/** The cores each of the scopes at `directories` uses over the next `ms`. */
async function coresOver(directories: readonly string[], ms: number): Promise<number[]> {
  const before = directories.map(usedMicros);
  const at = performance.now();
  await sleep(ms);
  const elapsed = (performance.now() - at) * 1000;
  return directories.map((directory, index) => (usedMicros(directory) - before[index]) / elapsed);
}

/** The CPU time the scope at `directory` has used, in microseconds. */
function usedMicros(directory: string): number {
  const text = readFileSync(join(directory, "cpu.stat"), "utf8");
  return Number(present(/^usage_usec (\d+)$/m.exec(text), "the usage_usec figure in the stat file")[1]);
}

/** A lease of `jobs` for the command in the scope `scope`. */
const lease = (scope: string, jobs: number): Lease => ({ id: scope, unit: RUN_UNIT, name: scope, jobs, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0, scope });

/** The `cpu.max` of the scope at `directory` once the board has written the limits of the lease `held`. */
async function quotaAfter(directory: string, held: Lease): Promise<string> {
  await boardLimits(join(directory, ".."), [held]);
  return readFileSync(join(directory, "cpu.max"), "utf8").trim();
}

/** Write the board's limits for `leases` over the slice at `directory`, with one ask waiting, so nothing is free. */
async function boardLimits(directory: string, leases: Lease[]): Promise<void> {
  const limits = new CpuLimits({ busctl: liveScopeSeams().busctl, isLoaded: isUnitLoaded, log: (line) => assert.fail(line) });
  await limits.apply({ leases, waiting: 1, now: Date.now(), sample: await sampleOf(directory) });
}

/** The sample of the host that reads the slice at `directory` alone. */
async function sampleOf(directory: string): Promise<HostSample> {
  const sample = await takeSample(liveSampleSeams({ [RUNS_CGROUP_ENV]: directory }));
  assert.ok(!("unavailable" in sample), "unavailable" in sample ? sample.unavailable : "");
  return sample;
}

/** The 16 processes used at most their 1 core and a little, and the booked work nearly all it had `alone`, as `used` says on `context`. */
function assertHeld(context: TestContext, alone: number, used: Used): void {
  figures(context, alone, used);
  assert.ok(used.hog <= 1.2, `the 16 processes used ${used.hog} cores`);
  assert.ok(used.booked >= 0.9 * alone, `the booked work used ${used.booked} of ${alone} cores`);
}

/** Say on `context` what the booked work and the busy processes `used`, beside what the booked work used `alone`. */
function figures(context: TestContext, alone: number, used: Used): void {
  context.diagnostic(`booked ${used.booked.toFixed(2)} cores (${alone.toFixed(2)} alone), 16 busy processes ${used.hog.toFixed(2)}`);
}
