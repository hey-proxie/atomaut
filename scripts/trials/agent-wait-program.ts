// @ts-check
/**
 * HEY-676: how long an agent waits for a processor on a full set of CPUs, and how long a check takes meanwhile. It makes runs with the checkout's own code (`scopeShell`, the CPU limits and the worker's
 * `commands-group.sh`), so the same file, run in a checkout of the merge base, measures how runs were made before. Every scope is in a slice inside the runs' slice, which the board does not list, and is pinned to the CPUs.
 *
 *     node scripts/trials/agent-wait.ts --cpus 0-3 --seconds 30 [--check "<command>"]
 *
 * In a worker's shell, whose `DBUS_SESSION_BUS_ADDRESS` is `disabled:`, unset that variable first, or no scope can be made.
 *
 * One run has 4 busy bare commands and the stand-in of an agent, which sleeps 10 ms and works 3 ms; 3 more have 2 busy bare commands each. The check runs in a scope of the same slice at a check's weight, 25. Linux with systemd.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CpuLimits } from "../../src/ticket-mode/cpu-limits/apply.ts";
import { liveScopeSeams } from "../../src/ticket-mode/run-scope/live.ts";
import { scopeShell } from "../../src/ticket-mode/run-scope/scope.ts";
import type { ScopeSeams } from "../../src/ticket-mode/run-scope/scope.types.ts";
import type { Checked, MadeRun, Place, Reading, Run, Waits } from "./agent-wait.types.ts";

const SCRIPT = fileURLToPath(new URL("../../src/ticket-mode/worker-files/commands-group.sh", import.meta.url));
const PROGRAM = fileURLToPath(new URL("agent-wait.ts", import.meta.url));
const SLEEP_MS = 10;
const WORK_MS = 3;
/** How long the runs and the check are busy before the stand-in starts. */
const SETTLE_MS = 10_000;
/** What a shell of a made run does: it starts each line of its input as a command of its own. */
const SHELL_LOOP = 'while IFS= read -r line; do eval "$line" & done; wait';

export const BUSY = "while :; do :; done";

/** The program: with `--stand-in` it is the stand-in of an agent, else it measures. */
export async function main(): Promise<void> {
  const { values } = parseArgs({ options: { "stand-in": { type: "string" }, cpus: { type: "string", default: "0-3" }, seconds: { type: "string", default: "30" }, check: { type: "string" } } });
  if (values["stand-in"] === undefined) await measure({ cpus: values.cpus, seconds: Number(values.seconds), check: values.check });
  else await standIn(Number(values["stand-in"]));
}

/** Take the `reading`: fill its CPUs in a slice of its own, which is stopped afterwards, and print what was read. */
async function measure(reading: Reading): Promise<void> {
  const slice = `agent-org-runs-agentwait${process.pid}.slice`;
  try {
    process.stdout.write(`${JSON.stringify(await readingIn(slice, reading))}\n`);
  } finally {
    await stopSlice(slice);
  }
}

/** Make the busy runs in `slice` on `cpus`, time the `check` beside them and measure the stand-in of the first for `seconds`. */
async function readingIn(slice: string, { cpus, seconds, check }: Reading) {
  const measured = await busyRuns({ slice, cpus });
  const checked = check === undefined ? null : timedCheck(check, { slice, cpus });
  await sleep(SETTLE_MS);
  const group = join(measured.own, "agent");
  const before = stalled(group);
  start(measured, standInCommand(seconds));
  const waits = await waitsOf(measured, seconds);
  const agentGroupPressurePercent = Number(((stalled(group) - before) / (seconds * 10_000)).toFixed(2));
  return { cpus, seconds, hasBareScope: measured.bare !== null, waits, agentGroupPressurePercent, check: await checked };
}

/** Four runs in the `place`, held to the limits: the first, which is answered, with 4 busy bare commands, the others with 2. */
async function busyRuns(place: Place): Promise<Run> {
  const measured = await madeRun({ ...place, name: "measured" });
  const others = await Promise.all(["b", "c", "d"].map((name) => madeRun({ ...place, name })));
  start(measured, ...Array.from({ length: 4 }, () => bareCommand(BUSY)));
  for (const other of others) start(other, bareCommand(BUSY), bareCommand(BUSY));
  await holdToLimits([measured, ...others]);
  return measured;
}

/** Make the run `name` of `made`: a shell in `slice` pinned to `cpus`, put in a run's scope as a pane's is, as before HEY-676 when `isAsBefore`. THROWS with what {@link scopeShell} says is wrong. */
export async function madeRun({ slice, cpus, name, isAsBefore = false }: MadeRun): Promise<Run> {
  const { shell, said } = await shellIn({ slice, cpus });
  const [unit, at] = [`agent-org-run-AGENTWAIT_${name}_${process.pid}`, Date.now()];
  const seams = isAsBefore ? seamsBefore(slice) : seamsIn(slice);
  const problem = await scopeShell(seams, { unit, at, shellPid: shell.pid ?? 0, session: "agent-wait" });
  if (problem !== null) throw new Error(problem);
  const own = cgroupDirectory(shell.pid ?? 0).replace(/\/agent$/, "");
  const bare = readdirSync(join(own, "..")).includes(`${unit}-bare-${at}.scope`) ? join(own, "..", `${unit}-bare-${at}.scope`) : null;
  return { shell, unit, scope: `${unit}-${at}.scope`, own, bare, said };
}

/** A shell of a made run, in a scope of `slice` that is no run's and pinned to `cpus`: one started by an agent is in a run's scope already, and would get no other. */
async function shellIn({ slice, cpus }: Place) {
  const shell = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, "--", "taskset", "-c", cpus, "bash", "-c", SHELL_LOOP], { stdio: ["pipe", "pipe", "inherit"] });
  let printed = "";
  shell.stdout.on("data", (chunk) => { printed += String(chunk); });
  await untilIn(shell.pid ?? 0, slice);
  return { shell, said: () => printed };
}

/** Wait until the process `pid` is in `slice`, for no longer than 10 s. */
async function untilIn(pid: number, slice: string): Promise<void> {
  for (const end = Date.now() + 10_000; !cgroupDirectory(pid).includes(slice); await sleep(50)) {
    if (Date.now() > end) throw new Error(`the shell did not move into ${slice}`);
  }
}

/** The cgroup directory of the process `pid`. */
const cgroupDirectory = (pid: number): string => join("/sys/fs/cgroup", /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1] ?? "");

/** The machine's scope seams, which make their scopes in `slice`. */
function seamsIn(slice: string): ScopeSeams {
  const live = liveScopeSeams();
  return { ...live, busctl: (commandArguments) => live.busctl(commandArguments.map((argument) => (argument === "agent-org-runs.slice" ? slice : argument))) };
}

/** {@link seamsIn} `slice`, as a release before HEY-676 made a run: no bare scope, and no weight. */
function seamsBefore(slice: string): ScopeSeams {
  const seams = seamsIn(slice);
  return { ...seams, startKeeper: undefined, busctl: (commandArguments) => seams.busctl(unweighted(commandArguments)) };
}

/** `commandArguments` without the CPU weight of the scope it starts, and with one property fewer. PURE. */
function unweighted(commandArguments: readonly string[]): string[] {
  const at = commandArguments.indexOf("CPUWeight");
  if (at === -1) return [...commandArguments];
  const count = commandArguments.indexOf("fail") + 1;
  const kept = commandArguments.map((argument, index) => (index === count ? String(Number(argument) - 1) : argument));
  return kept.filter((_argument, index) => index < at || index >= at + 3);
}

/** Have `run`'s shell start each of `commands`. */
export function start(run: Run, ...commands: string[]): void {
  run.shell.stdin?.write(commands.map((command) => `${command}\n`).join(""));
}

/** A bare command, as a Bash command of the agent's: its shell moves itself with the worker's script and then runs `command`. */
export const bareCommand = (command: string): string => `bash -c '. "${SCRIPT}"; ${command}'`;

/** Hold the scopes of `runs` to the limits the board gives on a host with nothing free. */
export async function holdToLimits(runs: readonly Run[]): Promise<void> {
  const limits = new CpuLimits({ ...liveScopeSeams(), log: (line) => process.stderr.write(`${line}\n`) });
  const scopes = runs.flatMap((run) => scopesOf(run));
  await limits.apply({ leases: [], waiting: 1, now: Date.now(), sample: { scopes, services: [], cores: availableParallelism() } as never });
}

/** The scopes of a run of `unit`, its own `scope` and its `bare` one where it has one, as a sample of the host holds them. PURE. */
function scopesOf({ unit, scope, bare }: Run) {
  const names = bare === null ? [scope] : [scope, bare.slice(bare.lastIndexOf("/") + 1)];
  return names.map((each) => ({ unit, scope: each, bytes: 0, cpuUsec: 0, swapBytes: 0 }));
}

/** Run `command` on `cpus` in `slice`, in a scope at a check's weight, and say how it ended and how long it took. */
async function timedCheck(command: string, { slice, cpus }: Place): Promise<Checked> {
  const began = Date.now();
  const options = ["--user", "--scope", "--quiet", `--slice=${slice}`, "-p", "CPUWeight=25"];
  const check = spawn("systemd-run", [...options, "--", "taskset", "-c", cpus, "sh", "-c", command], { stdio: ["ignore", 2, 2] });
  const [status] = (await once(check, "close")) as [number | null];
  return { status, seconds: Math.round((Date.now() - began) / 1000) };
}

/** The µs some task of the cgroup at `directory` has waited for a CPU. */
function stalled(directory: string): number {
  const pressure = readFileSync(join(directory, "cpu.pressure"), "utf8");
  return Number(/^some .*total=(\d+)$/m.exec(pressure)?.[1] ?? 0);
}

/** The command that runs the stand-in of an agent for `seconds`; it prints its {@link Waits} as one line. */
export const standInCommand = (seconds: number): string => `"${process.execPath}" "${PROGRAM}" --stand-in ${seconds}`;

/** The waits the stand-in of `run` printed, once it has, which takes `seconds`. */
export async function waitsOf(run: Run, seconds: number): Promise<Waits> {
  const end = Date.now() + (seconds + 60) * 1000;
  let printed = printedWaits(run);
  for (; printed === null && Date.now() < end; printed = printedWaits(run)) await sleep(200);
  if (printed === null) throw new Error("the stand-in of the agent printed nothing");
  return printed;
}

/** The waits among what `run` has printed, or null while there are none. */
function printedWaits(run: Run): Waits | null {
  const line = run.said().split("\n").find((each) => each.startsWith("{"));
  return line === undefined ? null : (JSON.parse(line) as Waits);
}

/** The stand-in of an agent, for `seconds`. */
async function standIn(seconds: number): Promise<void> {
  const [began, waitedBefore] = [performance.now(), scheduledWait()];
  const beyond = await turnsFor(seconds * 1000);
  const scheduledPerSecond = Number(((scheduledWait() - waitedBefore) / 1e6 / ((performance.now() - began) / 1000)).toFixed(2));
  process.stdout.write(`${JSON.stringify({ ...percentiles(beyond), scheduledPerSecond })}\n`);
}

/** For `ms`, sleep and work in turns, and answer how long each turn took beyond that. */
async function turnsFor(ms: number): Promise<number[]> {
  const beyond: number[] = [];
  for (const end = performance.now() + ms; performance.now() < end;) {
    beyond.push(await turn());
  }
  return beyond;
}

/** Sleep and work once, and answer how long that took beyond the two. */
async function turn(): Promise<number> {
  const asked = performance.now();
  await sleep(SLEEP_MS);
  for (const from = performance.now(); performance.now() - from < WORK_MS;);
  return Math.max(0, performance.now() - asked - SLEEP_MS - WORK_MS);
}

/** The 50th, 95th and 99th percentile of `beyond`. PURE. */
function percentiles(beyond: readonly number[]) {
  const sorted = beyond.toSorted((a, b) => a - b);
  const at = (share: number): number => Number(sorted[Math.floor(share * (sorted.length - 1))].toFixed(2));
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

/** The ns the scheduler has counted this thread as waiting. */
const scheduledWait = (): number => Number(readFileSync("/proc/thread-self/schedstat", "utf8").split(" ", 2)[1]);

/** Stop every scope of `slice`, keepers included. */
export async function stopSlice(slice: string): Promise<void> {
  await once(spawn("systemctl", ["--user", "stop", slice], { stdio: "ignore" }), "close");
}
