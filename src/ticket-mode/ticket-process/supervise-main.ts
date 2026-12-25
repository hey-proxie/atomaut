// @ts-check
/**
 * The program a ticket process's unit runs (HEY-261): `node supervise-main.ts <process folder>`. `atomaut process` starts it through `systemd-run`, and nobody types it. `supervisor.ts` decides; this file is its hands.
 *
 * IT ENDS WHAT IS IN ITS OWN CGROUP, which holds the command and everything the command started, detached or not. So it refuses to run anywhere but in a ticket process's unit.
 *
 * IT IMPORTS EVERYTHING AT ITS START, so an update that removes this version's folder does not break one that is running.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { attempt } from "../../lib/attempt.ts";
import { commandEnvironment } from "./command-env.ts";
import { serviceOfProcess } from "../jobserver/service.ts";
import { isHealthy, portProblem } from "./machine.ts";
import { outputLog } from "./output-log.ts";
import { type ProcessSpec, readSpec, readState, TICKET_UNIT, writeState } from "./record.ts";
import { LastLine } from "./stderr-line.ts";
import { type Child, supervise, type SupervisorSeams } from "./supervisor.ts";
import { watched } from "./watched-child.ts";
import { cleanExitDetail } from "./words.ts";

/** How long what is told to end has before it is killed: less than the unit's own `TimeoutStopSec`. */
const END_MS = 8_000;
const END_LOOK_MS = 100;
/** How long the last output of a command that has ended is waited for. */
const DRAIN_MS = 1_000;
const USAGE_EXIT = 2;

/** Whether systemd has told this program to stop. */
let isStopping = false;

/** Run the process whose files are in `dir`, when this is a unit of a ticket process's. */
async function main(dir: string): Promise<void> {
  const supervised = TICKET_UNIT.test(serviceOfProcess(process.pid) ?? "") ? supervisedIn(dir) : null;
  if (supervised === null) return refuse();
  const { spec, seams } = supervised;
  process.on("SIGTERM", () => void stop(spec, seams));
  await supervise(spec, seams);
  process.exit(0);
}

function refuse(): void {
  process.stderr.write("supervise-main: `atomaut process start` runs this in a unit of its own, with the folder of the process\n");
  process.exitCode = USAGE_EXIT;
}

/** What the folder `dir` says to run, with the machine's own seams for it, or null when it holds no process. */
function supervisedIn(dir: string): Readonly<{ spec: ProcessSpec; seams: SupervisorSeams }> | null {
  const spec = readSpec(dir);
  const begun = readState(dir)?.begun;
  return spec === null || begun === undefined ? null : { spec, seams: liveSeams(dir, spec, begun) };
}

/** The machine's own seams for `spec`, whose files are in `dir`, in the start that `begun` names. A state the disk refuses, to read or to write, is dropped, as its log is: a full disk must not end a server that runs. */
function liveSeams(dir: string, spec: ProcessSpec, begun: number): SupervisorSeams {
  const append = outputLog(dir);
  const tell: SupervisorSeams["tell"] = (state) => {
    append(`[atomaut process ${new Date().toISOString()}] ${[state.status, state.detail].filter(Boolean).join(": ")}\n`);
    attempt(() => { if (isStillOurs(dir, begun)) writeState(dir, { ...state, begun, at: Date.now() }); });
  };
  return { now: Date.now, wait: (ms) => wait(ms), start: () => startCommand(spec, append), portProblem, isHealthy, tell };
}

/** systemd stops the unit of `spec`, and has told the command so itself. Whoever asked for the stop records it, but for a limit that passed, which nobody else would: that is told through `seams`. */
async function stop(spec: ProcessSpec, seams: SupervisorSeams): Promise<void> {
  if (isStopping) return;
  if (seams.now() >= spec.deadline) seams.tell({ status: "limit", failures: 0, detail: "" });
  isStopping = true;
  await endOthers();
  process.exit(0);
}

/** Whether the record in `dir` is still this program's to write: it is not being stopped, and the name has not been stopped or started again since `begun`. */
function isStillOurs(dir: string, begun: number): boolean {
  const held = readState(dir);
  return !isStopping && held?.begun === begun && held.status !== "stopped";
}

/** Start the command of `spec`, its output going to `append`. */
function startCommand(spec: ProcessSpec, append: (chunk: Uint8Array) => void): Child {
  const [file = "", ...commandArguments] = spec.command;
  const environment = commandEnvironment(spec, process.env);
  const child = spawn(file, commandArguments, { cwd: spec.dir, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  const stderr = new LastLine();
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  child.stderr.on("data", (chunk: Buffer) => stderr.take(chunk));
  const secrets = spec.env.flatMap((name) => environment[name] ?? []);
  return watched(child, { drainMs: DRAIN_MS, endOthers, cleanDetail: () => cleanExitDetail(stderr.line, secrets) });
}

/** End every other process of this unit: SIGTERM, and SIGKILL for what still lives after {@link END_MS}. */
async function endOthers(): Promise<void> {
  signalAll("SIGTERM");
  for (let waited = 0; waited < END_MS && othersInUnit().length > 0; waited += END_LOOK_MS) await wait(END_LOOK_MS);
  signalAll("SIGKILL");
}

/** Send `signal` to every other process of this unit. */
function signalAll(signal: NodeJS.Signals): void {
  for (const pid of othersInUnit()) attempt(() => process.kill(pid, signal));
}

/** The other processes of this unit's cgroup. */
function othersInUnit(): number[] {
  const read = attempt(() => {
    const group = /^0::(.*)$/m.exec(readFileSync("/proc/self/cgroup", "utf8"))![1]!;
    return readFileSync(`/sys/fs/cgroup${group}/cgroup.procs`, "utf8").split("\n").filter(Boolean).map(Number);
  });
  return read.ok ? read.value.filter((pid) => pid !== process.pid) : [];
}

await main(process.argv[2] ?? "");
