/** What the tests of leases on a real host share: a jobserver over a slice of the test's own, real scopes of busy processes in it, and what their cgroups say. The host's pressure, load and memory figures are given as calm, since other work on the host decides the real ones. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { SERVICE_UNITS_ENV } from "../../plugins/programs/service-manager-under-tests.ts";
import { CpuLimits } from "../cpu-limits/apply.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { liveSampleSeams } from "../host-pressure/sample.ts";
import type { SampleSeams } from "../host-pressure/sample.types.ts";
import { isUnitLoaded, liveScopeSeams } from "../run-scope/live.ts";
import { socketStateDirectory } from "./desk.test.support.ts";
import type { JobserverClient } from "./index.types.ts";
import type { BusyScope, IsMet, Rig, RigNames, ScopeOfRun } from "./lease.host.types.ts";
import { Jobserver } from "./service.ts";
import { jobserverSocket } from "./socket.ts";
import { connectJobserver } from "./socket/client.ts";

/** What the test's own units begin with: the live scope seams read them, which the guard on the service manager refuses a test otherwise (HEY-373). */
const OWN_UNITS = "agent-org-run-HOSTTEST";
process.env[SERVICE_UNITS_ENV] = OWN_UNITS;

const MIN_CPUS = 8;
const WITHIN_MS = 30_000;
const LOOK_MS = 2000;
const CALM_PSI = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
const MEMINFO = "MemTotal: 67108864 kB\nMemAvailable: 50331648 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n";
Object.assign(process.env, withSessionBus(process.env));

/** Why a test on a real host cannot run here, or false. */
export function whyNotOnHost(): string | false {
  if (cpus().length < MIN_CPUS) return `it needs at least ${MIN_CPUS} CPUs, and this machine has ${cpus().length}`;
  return whyNoScopes();
}

/** Why a test that makes real scopes, however few CPUs it has, cannot run here, or false. */
export function whyNoScopes(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and busy processes: set ATOMAUT_HOST_TESTS=1 to run it";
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

/** A jobserver over a slice whose name starts with `named`, the slice of `RigNames`, for the run `unit`, whose holders are of that run too, unless `isShell` says they are a person's, with a client of its socket, its CPU limits written for real; all end with the test of `context`. */
export async function rigOf(context: TestContext, { slice: named, unit, isShell }: RigNames): Promise<Rig> {
  const slice = `${named}-${process.pid}-${Date.now()}.slice`;
  context.after(() => void execFileSync("systemctl", ["--user", "stop", slice]));
  const first = busy(context, { slice, unit: `${unit}-cmd-${Date.now()}0.scope`, count: 0, seconds: 300, properties: [] });
  const directory = await directoryOf(first, slice);
  const stateDirectory = socketStateDirectory();
  const jobserver = await startedJobserver(stateDirectory, { directory, unit: isShell === true ? null : unit });
  return { jobserver, client: await clientOf(context, jobserver, stateDirectory), slice, stateDirectory };
}

/** A client of the socket of `jobserver` in `stateDirectory`; both close with the test of `context`. */
async function clientOf(context: TestContext, jobserver: Jobserver, stateDirectory: string): Promise<JobserverClient> {
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  context.after(async () => {
    client.close();
    await jobserver.close();
  });
  return client;
}

/** A jobserver that keeps its state in `stateDirectory`, over the slice that holds the scope at `directory`, for the run `unit`, started. */
async function startedJobserver(stateDirectory: string, { directory, unit }: ScopeOfRun): Promise<Jobserver> {
  const limits = new CpuLimits({ busctl: liveScopeSeams().busctl, isLoaded: isUnitLoaded, log: (line) => assert.fail(line) });
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: () => ({ queue: { entries: [] } as never, clones: [], plans: false }), log: () => {}, seams: calmSeams(join(directory, "..")), unitOf: () => unit, settleMs: 0, limits: (look) => limits.apply(look) });
  await jobserver.start();
  return jobserver;
}

/** This machine's reads of the slice at `directory`, with calm pressure, no load and plenty of memory. */
const calmSeams = (directory: string): SampleSeams => ({ ...liveSampleSeams({ [RUNS_CGROUP_ENV]: directory }), pressure: async () => CALM_PSI, meminfo: async () => MEMINFO, load: () => 0, processorStat: undefined, children: undefined });

/** Have `jobserver` look at the host every {@link LOOK_MS} for `ms`. */
export async function looks({ jobserver }: Rig, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) await lookAndWait(jobserver);
}

/** One look of `jobserver`, and the wait for the next. */
async function lookAndWait(jobserver: Jobserver): Promise<void> {
  await jobserver.tick();
  await sleep(LOOK_MS);
}

/** Have the jobserver of `rig` look at the host until `isMet`, for no longer than `within`. */
export async function looksUntil(rig: Rig, isMet: IsMet, within: number = WITHIN_MS): Promise<void> {
  const end = Date.now() + within;
  while (!isMet()) {
    assert.ok(Date.now() < end, `not met within ${within / 1000} s: ${JSON.stringify(rig.jobserver.hostView().ledger)}`);
    await lookAndWait(rig.jobserver);
  }
}

/** `count` processes that spin for `seconds` in the scope `unit` of `slice`, or one that sleeps when there are none, with its `properties`, killed with the test of `context`. */
export function busy(context: TestContext, { slice, unit, count, seconds, properties }: BusyScope): ChildProcess {
  const script = count === 0 ? `sleep ${seconds}` : `for i in $(seq ${count}); do timeout ${seconds} sh -c 'while :; do :; done' & done; wait`;
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, ...properties, "--", "sh", "-c", script], { stdio: "ignore" });
  context.after(() => void child.kill());
  return child;
}

/** The cgroup directory of the scope the process of `child` is in, once it is in one of `slice`. */
export async function directoryOf(child: ChildProcess, slice: string): Promise<string> {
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
export function quotaCoresOf(directory: string): number {
  const file = join(directory, "cpu.max");
  const [quota, period] = existsSync(file) ? readFileSync(file, "utf8").trim().split(" ") : ["max"];
  return quota === "max" ? cpus().length : Number(quota) / Number(period);
}

/** The `name` figure of the `cpu.stat` of the scope at `directory`, or 0 for one it does not have. */
export function statOf(directory: string, name: string): number {
  const line = readFileSync(join(directory, "cpu.stat"), "utf8").split("\n").find((each) => each.startsWith(`${name} `));
  return Number(line?.slice(name.length + 1) ?? 0);
}
