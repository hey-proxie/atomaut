/**
 * HEY-528, ON THE HOST: a wide lease of 6 workers that started on 1 core holds more once cores are free, and its scope uses them; an ask of a round that started on those cores takes them back. Run with
 * ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 8 CPUs. It takes about 3 minutes, most of them the 60 s of calm before a lease grows.
 *
 * THE SCOPES, THEIR USE AND THEIR cpu.max ARE REAL, in a slice of the test's own. The host's pressure, load and memory figures are given as calm, since other work on the host decides the real ones.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { CpuLimits } from "../cpu-limits/apply.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { admit } from "../host-pressure/admission.ts";
import { liveSampleSeams } from "../host-pressure/sample.ts";
import type { SampleSeams } from "../host-pressure/sample.types.ts";
import { isUnitLoaded, liveScopeSeams } from "../run-scope/live.ts";
import { connectJobserver } from "./client.ts";
import { socketStateDirectory } from "./desk.test.support.ts";
import { Jobserver } from "./service.ts";
import { jobserverSocket } from "./socket.ts";
import type { BusyScope, IsMet, Rig } from "./wide-lease.host.types.ts";

const MIN_CPUS = 8;
const WORKERS = 6;
const SECONDS = 150;
const WITHIN_MS = 30_000;
const LOOK_MS = 2000;
const CALM_MS = 65_000;
const RUN_UNIT = "agent-org-run-HOSTTEST_528";
const CALM_PSI = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
const MEMINFO = "MemTotal: 67108864 kB\nMemAvailable: 50331648 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n";
Object.assign(process.env, withSessionBus(process.env));

const TEST = { skip: whyNot(), timeout: 240_000 };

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

test("HEY-528: a wide lease that began at 1 core holds more within 30 s of cores being free, and gives them back when a round's command asks", TEST, async (context) => {
  const rig = await rigOf(context);
  const { jobserver, client, slice } = rig;
  const other = await client.acquire({ pid: process.pid, name: "other", jobs: cpus().length - 3 }, () => {});
  assert.ok(other.ok);
  const unit = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const wide = await client.acquire({ pid: process.pid, name: "suite", jobs: WORKERS, minJobs: 1, scope: unit, wide: true }, () => {});
  assert.ok(wide.ok);
  assert.equal(wide.lease.jobs, 1);
  const directory = await directoryOf(busy(context, { slice, unit, count: WORKERS, properties: ["-p", `CPUQuota=${WORKERS * 100}%`] }), slice);
  await looks(rig, CALM_MS);
  const before = quotaCoresOf(directory);
  assert.ok(before < WORKERS, `held to ${before} cores, its lease and the free ones, once its runner has sized its pool`);
  const released = await client.release(other.lease.id);
  assert.ok(released.ok);
  const freed = Date.now();
  await looksUntil(rig, () => held(jobserver) > 1 && quotaCoresOf(directory) > before);
  context.diagnostic(`held ${held(jobserver)} cores ${(Date.now() - freed) / 1000} s after they were free`);
  const used = await coresOver(directory, 4000);
  context.diagnostic(`the scope used ${used.toFixed(2)} cores, throttled periods ${throttledOf(directory)}`);
  assert.ok(used > before, `it used ${used} cores, and was held to ${before} before`);
  const grown = held(jobserver);
  const view = jobserver.hostView();
  const admission = admit({ role: "round", keys: ["run:round:atomaut"] }, { sample: view.sample, state: view.state, ledger: view.ledger, peaks: view.peaks, runs: 0 }, { runs: 0, claims: [] });
  assert.ok("start" in admission, "a round starts on the cores the lease grew by");
  const round = `${RUN_UNIT}-cmd-${Date.now()}2.scope`;
  await directoryOf(busy(context, { slice, unit: round, count: 2, properties: [] }), slice);
  const free = cpus().length - 2 - grown;
  const quota = quotaCoresOf(directory);
  const asked = client.acquire({ pid: process.pid, name: "round-command", jobs: free + 2, scope: round, wait: true }, () => {});
  await looksUntil(rig, () => jobserver.hostView().ledger.some((lease) => lease.name === "round-command"));
  const answer = await asked;
  assert.ok(answer.ok);
  const left = held(jobserver);
  assert.ok(left < grown && left >= 1, `the wide lease holds ${left} of ${grown}`);
  await looksUntil(rig, () => quotaCoresOf(directory) < quota);
  context.diagnostic(`asked: the lease fell from ${grown} to ${left} cores and cpu.max from ${quota} to ${quotaCoresOf(directory)}`);
});

/** A jobserver over a slice of the test's own with a client of its socket, its CPU limits written for real; both end with the test of `context`. */
async function rigOf(context: TestContext): Promise<Rig> {
  const slice = `agent-org-hosttest528-${process.pid}-${Date.now()}.slice`;
  context.after(() => void execFileSync("systemctl", ["--user", "stop", slice]));
  const directory = await directoryOf(busy(context, { slice, unit: `${RUN_UNIT}-cmd-${Date.now()}0.scope`, count: 0, properties: [] }), slice);
  const limits = new CpuLimits({ busctl: liveScopeSeams().busctl, isLoaded: isUnitLoaded, log: (line) => assert.fail(line) });
  const stateDirectory = socketStateDirectory();
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue: { entries: [] } as never, clones: [], plans: false }), log: () => {}, seams: calmSeams(join(directory, "..")), unitOf: () => RUN_UNIT, settleMs: 0, limits: (look) => limits.apply(look) });
  await jobserver.start();
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  context.after(async () => {
    client.close();
    await jobserver.close();
  });
  return { jobserver, client, slice };
}

/** This machine's reads of the slice at `directory`, with calm pressure, no load and plenty of memory. */
const calmSeams = (directory: string): SampleSeams => ({ ...liveSampleSeams({ [RUNS_CGROUP_ENV]: directory }), pressure: async () => CALM_PSI, meminfo: async () => MEMINFO, load: () => 0, processorStat: undefined, children: undefined });

/** Have `jobserver` look at the host every {@link LOOK_MS} for `ms`. */
async function looks({ jobserver }: Rig, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) await lookAndWait(jobserver);
}

/** One look of `jobserver`, and the wait for the next. */
async function lookAndWait(jobserver: Jobserver): Promise<void> {
  await jobserver.tick();
  await sleep(LOOK_MS);
}

/** Have the jobserver of `rig` look at the host until `isMet`, for no longer than {@link WITHIN_MS}. */
async function looksUntil(rig: Rig, isMet: IsMet): Promise<void> {
  const end = Date.now() + WITHIN_MS;
  while (!isMet()) {
    assert.ok(Date.now() < end, `not met within ${WITHIN_MS / 1000} s: ${JSON.stringify(rig.jobserver.hostView().ledger)}`);
    await lookAndWait(rig.jobserver);
  }
}

/** The cores the wide lease of `jobserver` holds. */
const held = (jobserver: Jobserver): number => jobserver.hostView().ledger.find((lease) => lease.name === "suite")?.jobs ?? 0;

/** `count` processes that spin in the scope `unit` of `slice`, or one that sleeps when there are none, with its `properties`, killed with the test of `context`. */
function busy(context: TestContext, { slice, unit, count, properties }: BusyScope): ChildProcess {
  const script = count === 0 ? `sleep ${SECONDS}` : `for i in $(seq ${count}); do timeout ${SECONDS} sh -c 'while :; do :; done' & done; wait`;
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, ...properties, "--", "sh", "-c", script], { stdio: "ignore" });
  context.after(() => void child.kill());
  return child;
}

/** The cgroup directory of the scope the process of `child` is in, once it is in one of `slice`. */
async function directoryOf(child: ChildProcess, slice: string): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (!groupOf(child).includes(`/${slice}/`)) {
    assert.ok(Date.now() < deadline, "the processes are not in their slice");
    await sleep(50);
  }
  return join("/sys/fs/cgroup", groupOf(child));
}

/** The cgroup of the process of `child`. */
const groupOf = (child: ChildProcess): string => /^0::(.*)$/m.exec(readFileSync(`/proc/${child.pid}/cgroup`, "utf8"))?.[1] ?? "";

/** The cores the quota of the scope at `directory` allows: every core for none, and for no `cpu.max`, which systemd takes away with the last limit of a slice. */
function quotaCoresOf(directory: string): number {
  const file = join(directory, "cpu.max");
  const [quota, period] = existsSync(file) ? readFileSync(file, "utf8").trim().split(" ") : ["max"];
  return quota === "max" ? cpus().length : Number(quota) / Number(period);
}

const throttledOf = (directory: string): number => statOf(directory, "nr_throttled");

/** The `name` figure of the `cpu.stat` of the scope at `directory`, or 0 for one it does not have. */
function statOf(directory: string, name: string): number {
  const line = readFileSync(join(directory, "cpu.stat"), "utf8").split("\n").find((each) => each.startsWith(`${name} `));
  return Number(line?.slice(name.length + 1) ?? 0);
}

/** The cores the scope at `directory` uses over the next `ms`. */
async function coresOver(directory: string, ms: number): Promise<number> {
  const before = statOf(directory, "usage_usec");
  const at = performance.now();
  await sleep(ms);
  return (statOf(directory, "usage_usec") - before) / ((performance.now() - at) * 1000);
}
