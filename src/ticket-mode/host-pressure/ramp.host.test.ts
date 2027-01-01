/**
 * HEY-143, ON THE HOST: memory ramped across three runs' scopes is slowed, then frozen and thawed, with nothing OOM-killed and the board up; and no run scope is capped, one an earlier release capped included.
 * Run with ATOMAUT_HOST_TESTS=1 on a calm Linux host with PSI and a user systemd bus: it fills memory until about 4% is left.
 *
 * THE RELIEF UNDER TEST TOUCHES NO REAL RUN: the three scopes are in a slice of their own, outside the runs' slice, and that relief reads that slice alone. THE MEMORY IT FILLS IS THE HOST'S, so a board running on
 * the host reads the same pressure and may hold starts and freeze its own largest run meanwhile, and the pages pushed to swap stay there afterwards. Run it when that is acceptable, from outside the runs' slice,
 * so that a board that freezes the run that started it does not freeze the test too. Each allocator stops growing before the host is out of memory, ends by itself after a few minutes, and is the first thing the
 * kernel would kill.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { before, test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { DISK_PRESSURE, QUIET_LOOKS, waitForQuiet } from "../../../scripts/host-tests/wait-for-quiet-program.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { SERVICE_UNITS_ENV } from "../../plugins/programs/service-manager-under-tests.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { ordinaryFloor } from "../jobserver/booking/floor.ts";
import { budgetFor, gigabytes, reserveOf } from "../jobserver/budget.ts";
import { Jobserver, unitOfProcess } from "../jobserver/service.ts";
import { jobserverSocket } from "../jobserver/socket.ts";
import { connectJobserver } from "../jobserver/socket/client.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { COMMANDS_BYTES, COMMANDS_GROUP, COMMANDS_SWAP_BYTES } from "../run-scope/commands-limit.ts";
import { liveScopeSeams } from "../run-scope/live.ts";
import { scopeShell } from "../run-scope/scope.ts";
import type { Allocation, Cleanup, Condition, Ramped, ScopeOptions, StartedScope } from "./ramp.host.types.ts";
import { Relief } from "./relief.ts";
import { liveSampleSeams, takeSample } from "./sample.ts";
import type { HostSample } from "./sample.types.ts";
import { pressureState } from "./state.ts";
import type { Pressure } from "./state.types.ts";

/** What the test's own units begin with: the live scope seams read them, which the guard on the service manager refuses a test otherwise (HEY-373). */
const OWN_UNITS = "agent-org-run-HOSTTEST";
process.env[SERVICE_UNITS_ENV] = OWN_UNITS;

/** The slice systemd makes above the test's own, from its name. */
const PARENT_SLICE = "agent-org-hosttest.slice";

const BOARD = ["atomaut-herdr.service", "atomaut-instance.service", "atomaut-ui.service"];
const CGROUP_ROOT = "/sys/fs/cgroup";

/** The share of the host's memory the ramp leaves available, the share no allocator grows past, and the share under which the test ends the ramp whatever it was doing. */
const LEFT_SHARE = 0.04;
const FLOOR_SHARE = 0.03;
const UNSAFE_SHARE = 0.02;

/** How the memory to be filled is split over the three runs: the first is the largest, the last the smallest. */
const RUN_SHARES = [0.5, 0.3, 0.2] as const;

const RAMP_LIMIT_MS = 5 * 60_000;
const PRESSURE_WAIT_MS = 120_000;
const FREEZE_WAIT_MS = 120_000;
const THAW_WAIT_MS = 90_000;
const UNIT_WAIT_MS = 10_000;

/**
 * 64 MB every 250 ms (256 MB/s), each written so the kernel holds it, up to the bytes of its first argument, while more than the share of its second is available. Once it has been frozen (a tick ten seconds late)
 * it grows no more. It ends by itself after six minutes, and asks the kernel to kill it before anything else.
 */
const ALLOCATOR = String.raw`
const { readFileSync, writeFileSync } = require("node:fs");
writeFileSync("/proc/self/oom_score_adj", "1000");
const figure = (name) => Number(new RegExp(name + ":\\s+(\\d+)").exec(readFileSync("/proc/meminfo", "utf8"))[1]);
const [target, floor] = process.argv.slice(1).map(Number);
const step = 64 * 1024 * 1024;
const held = [];
let last = Date.now();
let wasFrozen = false;
setInterval(() => {
  wasFrozen ||= Date.now() - last > 10000;
  last = Date.now();
  if (!wasFrozen && held.length * step < target && figure("MemAvailable") > figure("MemTotal") * floor) held.push(Buffer.alloc(step, 1));
}, 250);
setTimeout(() => process.exit(0), 360000);
`;

restoreSessionBus();

/** Reading this file's modules from a cold disk stalls it again (HEY-551), so the tests wait before their first look. A hook runs it, so that the wait is not counted against a test's time. */
async function waitForQuietDisk(): Promise<void> {
  if (whyNot() === false) await waitForQuiet(DISK_PRESSURE, QUIET_LOOKS);
}

/** Why these tests cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and fills memory: set ATOMAUT_HOST_TESTS=1 to run it";
  return hasUserBus() && existsSync("/proc/pressure/memory") ? false : "this machine has no user bus that busctl reaches, or no PSI";
}

function hasUserBus(): boolean {
  try {
    execFileSync("busctl", ["--user", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Give this process the bus a run has switched off (HEY-294): `busctl --user` needs it, and without it these tests skip without a word. */
function restoreSessionBus(): void {
  Object.assign(process.env, withSessionBus(process.env));
}

const systemctl = (...arguments_: string[]): string => execFileSync("systemctl", ["--user", ...arguments_], { encoding: "utf8" }).trim();

const boardState = (): string[] => BOARD.map((unit) => `${unit} ${systemctl("show", "-p", "ActiveState", "-p", "MainPID", unit).replaceAll('\n', " ")}`);

const oomKills = (text: string): number => Number(present(/^oom_kill (\d+)$/m.exec(text), "the oom kill count in the text")[1]);

const hostOomKills = (): number => oomKills(readFileSync("/proc/vmstat", "utf8"));

/** The text of the file `name` of the cgroup `directory`. */
const cgroupFile = (directory: string, name: string): string => readFileSync(join(directory, name), "utf8").trim();

/** The host as it is now, from the machine's own files. */
async function liveLook(): Promise<HostSample> {
  const sample = await takeSample(liveSampleSeams({}));
  assert.ok(!("unavailable" in sample), "unavailable" in sample ? sample.unavailable : "");
  return sample;
}


/**
 * Three runs' scopes in `slice`, named with `stamp`, filling together all of `sample`'s memory but {@link LEFT_SHARE}, with no swap of their own so what they take stays taken. The last two stop at their share of
 * it; the first, the largest, grows on until only that much is left, however much the host has found meanwhile.
 */
async function ramp(slice: string, sample: HostSample, stamp: number): Promise<Ramped[]> {
  const fill = sample.availableBytes - sample.totalBytes * LEFT_SHARE;
  const started: Ramped[] = [];
  for (const [index, share] of RUN_SHARES.entries()) {
    const upTo = index === 0 ? [Infinity, LEFT_SHARE] : [Math.floor(fill * share), FLOOR_SHARE];
    started.push(await allocating({ unit: `agent-org-run-HOSTTEST_${index + 1}`, slice, stamp }, upTo));
  }
  return started;
}

/** An allocator told `upTo` where to stop (its bytes and the share left available) in a scope of the run `unit`, in `slice`, named with `stamp`. */
async function allocating({ unit, slice, stamp }: Readonly<Allocation>, upTo: readonly number[]): Promise<Ramped> {
  const made = await inScope({ unit: `${unit}-${stamp}.scope`, slice, properties: ["MemorySwapMax=0"] }, [process.execPath, "-e", ALLOCATOR, ...upTo.map(String)]);
  return { unit, ...made };
}

/** A process started by `systemd-run` in the scope `unit` of the `slice`, running `command` with the scope's `properties`, once it is in that scope. */
async function inScope({ unit, slice, properties = [] }: Readonly<ScopeOptions>, command: readonly string[]): Promise<Readonly<StartedScope>> {
  const set = properties.flatMap((property) => ["-p", property]);
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, ...set, "--", ...command], { stdio: "ignore" });
  await until(`${unit} has its process`, () => cgroupOf(present(child.pid, "the process id of the unit child")).endsWith(`/${unit}`), UNIT_WAIT_MS);
  return { child, dir: cgroupOf(present(child.pid, "the process id of the unit child")) };
}

/** Wait until `holds`, for at most `ms`, and fail naming `what` when it never does. */
async function until(what: string, holds: Condition, ms: number): Promise<void> {
  for (const deadline = Date.now() + ms; !holds(); await sleep(250)) assert.ok(Date.now() < deadline, `${what}: not within ${ms / 1000} s`);
}

/** The cgroup directory of the process `pid`, or "" when it cannot be read. */
function cgroupOf(pid: number): string {
  try {
    const cgroupPath = present(/^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8")), "the cgroup path of the process");
    return join(CGROUP_ROOT, cgroupPath[1]);
  } catch {
    return "";
  }
}

/** The branch's jobserver and relief, reading only the slice at `sliceDirectory`, with what they saw and said; their log goes to `context`. */
function controller(context: TestContext, sliceDirectory: string) {
  const stateDirectory = temporaryDirectory("ramp-");
  const states: Pressure[] = [];
  const told: string[] = [];
  const log = (line: string): void => context.diagnostic(line);
  const relief = new Relief({ stateDir: stateDirectory, log, sliceDir: async () => sliceDirectory, write: (path, text) => writeFile(path, text), ownUnit: unitOfProcess(process.pid), phaseOf: () => null,
    tell: (unit, text) => void told.push(`${unit}: ${text}`) });
  const jobserver = new Jobserver({
    stateDir: stateDirectory, log, keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), seams: liveSampleSeams({ [RUNS_CGROUP_ENV]: sliceDirectory }),
    onSample: async (sample, state) => {
      if (state !== null) states.push(state.state);
      await relief.onSample(sample, state);
    },
  });
  return { stateDir: stateDirectory, states, told, jobserver };
}

/** What the jobserver at `stateDirectory` answers a request for one job while the host is as it is. */
async function askForOneJob(stateDirectory: string) {
  using client = await connectJobserver(jobserverSocket(stateDirectory));
  return await client.acquire({ pid: process.pid, name: "ramp", jobs: 1, memoryBytes: 1 }, () => {});
}

/** The test's own safety net, not the board's behaviour: end the `runs` of `slice`, saying so to `context`, when memory is all but gone or the ramp has run too long. Returns what stops the watch. */
function safetyNet(context: TestContext, slice: string, runs: readonly Ramped[]): Cleanup {
  const started = Date.now();
  const watch = setInterval(() => {
    const meminfo = readFileSync("/proc/meminfo", "utf8");
    const figure = (name: string): number => Number(present(new RegExp(String.raw`^${name}:\s+(\d+)`, "m").exec(meminfo), "the meminfo line with the given name")[1]);
    if (figure("MemAvailable") >= figure("MemTotal") * UNSAFE_SHARE && Date.now() - started < RAMP_LIMIT_MS) return;
    context.diagnostic("safety net: ending the ramp");
    void clearAway(slice, runs);
    clearInterval(watch);
  }, 1000);
  return () => clearInterval(watch);
}

/** End the ramp of `runs` and take its `slice` away: what is frozen is thawed first, so that every process can act on being ended. */
async function clearAway(slice: string, runs: readonly Ramped[]): Promise<void> {
  for (const { dir, child } of runs) {
    if (existsSync(dir)) await attemptAsync(() => writeFile(join(dir, "cgroup.freeze"), "0"));
    child.kill("SIGKILL");
  }
  systemctl("stop", slice, PARENT_SLICE);
}

/** Assert that the `sample` of a quiet host gives a single run most of the machine, and tell `context` what it gives. */
function assertQuietHostGivesMost(context: TestContext, sample: HostSample): void {
  const state = pressureState(sample, null);
  assert.equal(state.state, "calm", `the host is not quiet: ${state.why}`);
  assert.ok(sample.availableBytes >= sample.totalBytes / 2, `the host is not quiet: ${gigabytes(sample.availableBytes)} of ${gigabytes(sample.totalBytes)} available`);
  const budget = budgetFor({ unit: null, pid: process.pid }, { sample, state, ledger: [], runCores: 1 });
  context.diagnostic(`quiet host: ${budget.jobs} of ${sample.cores} cores, ${gigabytes(budget.memoryBytes)} of ${gigabytes(sample.availableBytes)} available`);
  const reserve = reserveOf(sample);
  assert.ok(budget.jobs >= sample.cores - 1 - reserve.tokens, `jobs ${budget.jobs} of ${sample.cores} cores`);
  assert.ok(budget.memoryBytes >= sample.availableBytes * 0.9 - ordinaryFloor(sample) - reserve.memoryBytes, `${gigabytes(budget.memoryBytes)} of ${gigabytes(sample.availableBytes)}`);
}

before(waitForQuietDisk);

test("HEY-143: a quiet host's budget covers most of it, and memory ramped across three runs is held, frozen and thawed with nothing OOM-killed", { skip: whyNot(), timeout: RAMP_LIMIT_MS + 60_000 }, async (context) => {
  const sample = await liveLook();
  assertQuietHostGivesMost(context, sample);
  const board = boardState();
  assert.ok(board.every((state) => state.includes("ActiveState=active")), board.join("; "));
  const killedBefore = hostOomKills();
  const stamp = Date.now();
  const slice = `agent-org-hosttest-${stamp}.slice`;
  const runs = await ramp(slice, sample, stamp);
  const stopWatching = safetyNet(context, slice, runs);
  const { stateDir, states, told, jobserver } = controller(context, join(runs[0].dir, ".."));
  context.after(async () => {
    context.diagnostic(`oom_kill on the host: ${killedBefore} before the ramp, ${hostOomKills()} after it`);
    stopWatching();
    await jobserver.close();
    await clearAway(slice, runs);
  });
  await jobserver.start();
  const [largest, , smallest] = runs as [Ramped, Ramped, Ramped];
  const isFrozen = ({ dir }: Ramped): boolean => cgroupFile(dir, "cgroup.freeze") === "1";

  await until("the host is under pressure", () => states.at(-1) === "pressure", PRESSURE_WAIT_MS);
  const refused = await askForOneJob(stateDir);
  assert.equal(refused.ok, false, "slowed: nothing is granted under pressure");
  assert.match(refused.ok ? "" : refused.reason, /under pressure/);

  await until("the largest run is frozen", () => isFrozen(largest), FREEZE_WAIT_MS);
  assert.deepEqual(runs.map(isFrozen), [true, false, false], "the largest alone");
  const current = Number(cgroupFile(largest.dir, "memory.current"));
  context.diagnostic(`frozen: ${largest.unit} at ${gigabytes(current)}`);

  assert.equal(oomKills(cgroupFile(smallest.dir, "memory.events")), 0, smallest.unit);
  smallest.child.kill("SIGKILL");
  await until("the frozen run is thawed", () => !isFrozen(largest), THAW_WAIT_MS);
  await until("its worker is told", () => told.length === 1, UNIT_WAIT_MS);
  assert.match(told[0], new RegExp(`^${largest.unit}: Your run was frozen for `));

  for (const run of runs.slice(0, 2)) assert.equal(oomKills(cgroupFile(run.dir, "memory.events")), 0, run.unit);
  assert.equal(hostOomKills(), killedBefore, "nothing on the host was OOM-killed");
  assert.deepEqual(boardState(), board, "herdr, the instance and the ui are as they were");
  context.diagnostic(board.join("; "));
});

/** The limits of the cgroup `directory`, on memory and on swap. */
const limitsOf = (directory: string): string[] => [cgroupFile(directory, "memory.max"), cgroupFile(directory, "memory.swap.max")];

test("HEY-143: a new run's scope has no memory cap, and one an earlier release capped loses it, on the running scope", { skip: whyNot(), timeout: 60_000 }, async (context) => {
  const stamp = Date.now();
  const slice = `agent-org-hosttest-${stamp}.slice`;
  const shell = spawn("systemd-run", ["--user", "--scope", "--quiet", "--slice=app.slice", "--", "sh", "-c", "sleep 30 & wait"], { stdio: "ignore" });
  const old = await inScope({ unit: `agent-org-run-HOSTTEST_8-${stamp}.scope`, slice, properties: ["MemoryMax=25%", "MemorySwapMax=0"] }, ["sleep", "30"]);
  context.after(() => {
    shell.kill("SIGKILL");
    old.child.kill("SIGKILL");
    systemctl("stop", slice, `agent-org-run-HOSTTEST_9-${stamp}.scope`, `agent-org-run-HOSTTEST_9-bare-${stamp}.scope`, PARENT_SLICE);
  });
  const childOf = (): number => Number(readFileSync(`/proc/${shell.pid}/task/${shell.pid}/children`, "utf8").trim().split(" ", 1)[0]);
  await until("the shell has its child", () => cgroupOf(present(shell.pid, "the process id of the test shell")).includes("/app.slice/") && childOf() > 0, UNIT_WAIT_MS);
  const child = childOf();

  assert.equal(await scopeShell(liveScopeSeams(), { unit: "agent-org-run-HOSTTEST_9", at: stamp, shellPid: present(shell.pid, "the process id of the test shell"), session: "host-test" }), null);
  const made = cgroupOf(present(shell.pid, "the process id of the test shell"));
  assert.match(made, /\/agent-org-runs\.slice\/agent-org-run-HOSTTEST_9-\d+\.scope\/agent$/);
  const scope = dirname(made);
  assert.deepEqual(limitsOf(scope), ["max", "max"]);
  assert.deepEqual(limitsOf(made), ["max", "max"]);
  const commands = join(scope, COMMANDS_GROUP);
  assert.deepEqual(limitsOf(commands), [String(COMMANDS_BYTES), String(COMMANDS_SWAP_BYTES)]);
  assert.equal(cgroupOf(child), made, "the child born before the move was moved too");
  for (const pid of [present(shell.pid, "the process id of the test shell"), child]) assert.equal(readFileSync(`/proc/${pid}/oom_score_adj`, "utf8").trim(), "500");

  const capped = limitsOf(old.dir);
  assert.match(capped[0], /^\d+$/);
  assert.equal(capped[1], "0");
  assert.equal(await scopeShell(liveScopeSeams(), { unit: "agent-org-run-HOSTTEST_8", at: stamp, shellPid: present(old.child.pid, "the process id of the older child"), session: "host-test" }), null);
  assert.deepEqual(limitsOf(old.dir), ["max", "max"]);
  context.diagnostic(`new scope ${limitsOf(made).join("/")}; earlier scope ${capped.join("/")} -> ${limitsOf(old.dir).join("/")}`);
});
