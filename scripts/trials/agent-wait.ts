// @ts-check
/**
 * HEY-676: how long an agent waits for a processor on a full set of CPUs, and how long a check takes meanwhile. It makes runs with the checkout's own code (`scopeShell`, the CPU limits and the worker's
 * `commands-group.sh`), so the same file, run in a checkout of the merge base, measures how runs were made before. Every scope is in a slice inside the runs' slice, which the board does not list, and is pinned to the CPUs.
 *
 *     node scripts/trials/agent-wait.ts --cpus 0-3 --seconds 30 [--check "<command>"]
 *
 * One run has 4 busy bare commands and the stand-in of an agent, which sleeps 10 ms and works 3 ms; 3 more have 2 busy bare commands each. The check runs in a scope of the same slice at a check's weight, 25. Linux with systemd.
 */
import { spawn } from "node:child_process";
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
import type { MadeRun, Run, Waits } from "./agent-wait.types.ts";

const SCRIPT = fileURLToPath(new URL("../../src/ticket-mode/worker-files/commands-group.sh", import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const SLEEP_MS = 10;
const WORK_MS = 3;

/** The command that runs the stand-in of an agent for `seconds`; it prints its {@link Waits} as one line. */
export const standInCommand = (seconds: number): string => `"${process.execPath}" "${SELF}" --stand-in ${seconds}`;

/** A bare command, as a Bash command of the agent's: its shell moves itself with the worker's script and then runs `command`. */
export const bareCommand = (command: string): string => `bash -c '. "${SCRIPT}"; ${command}'`;

export const BUSY = "while :; do :; done";

/** The cgroup directory of the process `pid`. */
const cgroupDirectory = (pid: number | string): string => join("/sys/fs/cgroup", /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1] ?? "");

/** The machine's scope seams, which make their scopes in `slice`; `asBefore` makes them with no bare scope and no weight. */
function seamsIn(slice: string, asBefore: boolean): ScopeSeams {
  const live = liveScopeSeams();
  const busctl = (commandArguments: readonly string[]): Promise<void> => {
    const placed = commandArguments.map((argument) => (argument === "agent-org-runs.slice" ? slice : argument));
    const weight = asBefore ? placed.indexOf("CPUWeight") : -1;
    if (weight !== -1) placed.splice(weight, 3);
    if (weight !== -1) placed[placed.indexOf("fail") + 1] = String(Number(placed[placed.indexOf("fail") + 1]) - 1);
    return live.busctl(placed);
  };
  return asBefore ? { ...live, busctl, startKeeper: undefined } : { ...live, busctl };
}

/** Make the run `name`: a shell pinned to `cpus`, put in its scope as a pane's is. THROWS with what {@link scopeShell} says is wrong. */
export async function madeRun({ slice, cpus, name, asBefore = false }: MadeRun): Promise<Run> {
  // In a scope of its own first: a shell started by an agent is in a run's scope already, and would get no other.
  const loop = ["taskset", "-c", cpus, "bash", "-c", 'while IFS= read -r line; do eval "$line" & done; wait'];
  const shell = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, "--", ...loop], { stdio: ["pipe", "pipe", "inherit"] });
  for (const end = Date.now() + 10_000; !cgroupDirectory(shell.pid ?? 0).includes(slice); await sleep(50)) {
    if (Date.now() > end) throw new Error(`the shell did not move into ${slice}`);
  }
  let said = "";
  shell.stdout?.on("data", (chunk) => { said += String(chunk); });
  const unit = `agent-org-run-AGENTWAIT_${name}_${process.pid}`;
  const at = Date.now();
  const problem = await scopeShell(seamsIn(slice, asBefore), { unit, at, shellPid: shell.pid ?? 0, session: "agent-wait" });
  if (problem !== null) throw new Error(problem);
  const own = cgroupDirectory(shell.pid ?? 0).replace(/\/agent$/, "");
  const bareName = readdirSync(join(own, "..")).find((entry) => entry === `${unit}-bare-${at}.scope`);
  return { shell, unit, scope: `${unit}-${at}.scope`, own, bare: bareName === undefined ? null : join(own, "..", bareName), said: () => said };
}

/** Have `run`'s shell start each of `commands`. */
export function start(run: Run, ...commands: string[]): void {
  run.shell.stdin?.write(commands.map((command) => `${command}\n`).join(""));
}

/** Hold the scopes of `runs` to the limits the board gives on a host with nothing free. */
export async function holdToLimits(runs: readonly Run[]): Promise<void> {
  const scopes = runs.flatMap(({ unit, scope, bare }) => [scope, ...(bare === null ? [] : [bare.slice(bare.lastIndexOf("/") + 1)])].map((each) => ({ unit, scope: each, bytes: 0, cpuUsec: 0, swapBytes: 0 })));
  const limits = new CpuLimits({ ...liveScopeSeams(), log: (line) => process.stderr.write(`${line}\n`) });
  await limits.apply({ leases: [], waiting: 1, now: Date.now(), sample: { scopes, services: [], cores: availableParallelism() } as never });
}

/** Stop every scope of `slice`, keepers included. */
export async function stopSlice(slice: string): Promise<void> {
  await new Promise((done) => spawn("systemctl", ["--user", "stop", slice], { stdio: "ignore" }).on("close", done));
}

/** The waits the stand-in of `run` printed, once it has. */
export async function waitsOf(run: Run, seconds: number): Promise<Waits> {
  for (const end = Date.now() + (seconds + 60) * 1000; Date.now() < end; await sleep(200)) {
    const line = run.said().split("\n").find((each) => each.startsWith("{"));
    if (line !== undefined) return JSON.parse(line) as Waits;
  }
  throw new Error("the stand-in of the agent printed nothing");
}

/** The ns the scheduler has counted this thread as waiting. */
const scheduledWait = (): number => Number(readFileSync("/proc/thread-self/schedstat", "utf8").split(" ")[1]);

/** The stand-in of an agent, for `seconds`. */
async function standIn(seconds: number): Promise<void> {
  const beyond: number[] = [];
  const [began, waitedBefore] = [performance.now(), scheduledWait()];
  while (performance.now() - began < seconds * 1000) {
    const asked = performance.now();
    await sleep(SLEEP_MS);
    for (const from = performance.now(); performance.now() - from < WORK_MS;);
    beyond.push(Math.max(0, performance.now() - asked - SLEEP_MS - WORK_MS));
  }
  const sorted = beyond.toSorted((a, b) => a - b);
  const at = (share: number): number => Number(sorted[Math.floor(share * (sorted.length - 1))].toFixed(2));
  const scheduledPerSecond = Number(((scheduledWait() - waitedBefore) / 1e6 / ((performance.now() - began) / 1000)).toFixed(2));
  process.stdout.write(`${JSON.stringify({ p50: at(0.5), p95: at(0.95), p99: at(0.99), scheduledPerSecond })}\n`);
}

/** The µs some task of the cgroup at `directory` has waited for a CPU. */
const stalled = (directory: string): number => Number(/^some .*total=(\d+)$/m.exec(readFileSync(join(directory, "cpu.pressure"), "utf8"))?.[1] ?? 0);

/** Run `command` on `cpus` in a scope of `slice` at a check's weight, and say how it ended and how long it took. */
function timedCheck(command: string, { slice, cpus }: Pick<MadeRun, "slice" | "cpus">): Promise<{ status: number | null; seconds: number }> {
  const began = Date.now();
  const check = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, "-p", "CPUWeight=25", "--", "taskset", "-c", cpus, "sh", "-c", command], { stdio: ["ignore", 2, 2] });
  return new Promise((done) => check.on("close", (status) => done({ status, seconds: Math.round((Date.now() - began) / 1000) })));
}

/** Fill the CPUs, measure the stand-in for `seconds`, time `check` if one is given, and print what was read. */
async function measure(cpus: string, seconds: number, check: string | undefined): Promise<void> {
  const slice = `agent-org-runs-agentwait${process.pid}.slice`;
  try {
    const runs: Run[] = [];
    for (const name of ["measured", "b", "c", "d"]) runs.push(await madeRun({ slice, cpus, name }));
    const [measured, ...others] = runs;
    start(measured, ...Array<string>(4).fill(bareCommand(BUSY)));
    for (const other of others) start(other, bareCommand(BUSY), bareCommand(BUSY));
    await holdToLimits(runs);
    const checked = check === undefined ? null : timedCheck(check, { slice, cpus });
    await sleep(10_000);
    const group = join(measured.own, "agent");
    const before = stalled(group);
    start(measured, standInCommand(seconds));
    const waits = await waitsOf(measured, seconds);
    const pressure = Number(((stalled(group) - before) / (seconds * 10_000)).toFixed(2));
    process.stdout.write(`${JSON.stringify({ cpus, seconds, hasBareScope: measured.bare !== null, waits, agentGroupPressurePercent: pressure, check: await checked })}\n`);
  } finally {
    await stopSlice(slice);
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { "stand-in": { type: "string" }, cpus: { type: "string", default: "0-3" }, seconds: { type: "string", default: "30" }, check: { type: "string" } } });
  await (values["stand-in"] === undefined ? measure(values.cpus, Number(values.seconds), values.check) : standIn(Number(values["stand-in"])));
}
