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
import { present } from "../../lib/present.ts";
import { serviceOfProcess } from "../jobserver/service.ts";
import { commandEnvironment } from "./command-environment.ts";
import { endingOfOthers, KILLED } from "./end-others.ts";
import type { Ending } from "./end-others.types.ts";
import { isHealthy, portProblem } from "./machine.ts";
import { outputLog } from "./output-log.ts";
import { readSpec, readState, TICKET_UNIT, writeKill, writeState } from "./record.ts";
import type { ProcessSpec } from "./record.types.ts";
import { LastLine } from "./stderr-line.ts";
import type { ChunkAppend, SupervisedProcess } from "./supervise-main.types.ts";
import { supervise } from "./supervisor.ts";
import type { Child, SupervisorSeams } from "./supervisor.types.ts";
import { watched } from "./watched-child.ts";
import { cleanExitDetail } from "./words.ts";

/** How long the last output of a command that has ended is waited for. */
const DRAIN_MS = 1000;
const USAGE_EXIT = 2;

/** The one ending of the other processes of this unit, for a stop and for the command's own end. */
const endOthers: Ending = endingOfOthers({ now: () => performance.now(), wait: (ms) => wait(ms), others: othersInUnit, signal: (pid, name) => void attempt(() => process.kill(pid, name)) });

/** Whether systemd has told this program to stop, held in an object so the flag is shared state on purpose. */
const stopping = { requested: false };

/** Run the process whose files are in `directory`, when this is a unit of a ticket process's. */
async function main(directory: string): Promise<void> {
  const supervised = TICKET_UNIT.test(serviceOfProcess(process.pid) ?? "") ? supervisedIn(directory) : null;
  if (supervised === null) return refuse();
  const { spec, seams } = supervised;
  process.on("SIGTERM", () => void stop(supervised));
  await supervise(spec, seams);
  process.exit(0);
}

function refuse(): void {
  process.stderr.write("supervise-main: `atomaut process start` runs this in a unit of its own, with the folder of the process\n");
  process.exitCode = USAGE_EXIT;
}

/** What the folder `directory` says to run, with the machine's own seams for it, or null when it holds no process. */
function supervisedIn(directory: string): SupervisedProcess | null {
  const spec = readSpec(directory);
  const begun = readState(directory)?.begun;
  if (spec === null || begun === undefined) return null;
  return { spec, seams: liveSeams(directory, spec, begun), sayKilled: () => recordKill(directory, begun) };
}

/** Say in the log and the record in `directory` that the start `begun` names had to be killed. */
function recordKill(directory: string, begun: number): void {
  outputLog(directory)(`[atomaut process ${new Date().toISOString()}] ${KILLED}\n`);
  attempt(() => writeKill(directory, begun, KILLED));
}

/** The machine's own seams for `spec`, whose files are in `directory`, in the start that `begun` names. A state the disk refuses, to read or to write, is dropped, as its log is: a full disk must not end a server that runs. */
function liveSeams(directory: string, spec: ProcessSpec, begun: number): SupervisorSeams {
  const append = outputLog(directory);
  const tell: SupervisorSeams["tell"] = (state) => {
    append(`[atomaut process ${new Date().toISOString()}] ${[state.status, state.detail].filter(Boolean).join(": ")}\n`);
    attempt(() => { if (isStillOurs(directory, begun)) writeState(directory, { ...state, begun, at: Date.now() }); });
  };
  return { now: Date.now, wait: (ms) => wait(ms), start: () => startCommand(spec, append), portProblem, isHealthy, tell };
}

/** systemd stops the unit of `spec`, and has told the command so itself. `sayKilled` tells that the others had to be killed. Whoever asked for the stop records it, but for a limit that passed, which nobody else would: that is told through `seams`. */
async function stop({ spec, seams, sayKilled }: SupervisedProcess): Promise<void> {
  if (stopping.requested) return;
  if (seams.now() >= spec.deadline) seams.tell({ status: "limit", failures: 0, detail: "" });
  stopping.requested = true;
  if (await endOthers()) sayKilled();
  process.exit(0);
}

/** Whether the record in `directory` is still this program's to write: it is not being stopped, and the name has not been stopped or started again since `begun`. */
function isStillOurs(directory: string, begun: number): boolean {
  const held = readState(directory);
  return !stopping.requested && held?.begun === begun && held.status !== "stopped";
}

/** Start the command of `spec`, its output going to `append`. */
function startCommand(spec: ProcessSpec, append: ChunkAppend): Child {
  const [file = "", ...commandArguments] = spec.command;
  const environment = commandEnvironment(spec, process.env);
  const child = spawn(file, commandArguments, { cwd: spec.dir, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  const stderr = new LastLine();
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  child.stderr.on("data", (chunk: Buffer) => stderr.take(chunk));
  const secrets = spec.env.flatMap((name) => environment[name] ?? []);
  return watched(child, { drainMs: DRAIN_MS, endOthers: async () => void (await endOthers()), cleanDetail: () => cleanExitDetail(stderr.line, secrets) });
}

/** The other processes of this unit's cgroup. */
function othersInUnit(): number[] {
  const read = attempt(() => {
    const [, group] = present(/^0::(.*)$/m.exec(readFileSync("/proc/self/cgroup", "utf8")), "the cgroup of this process");
    return readFileSync(`/sys/fs/cgroup${group}/cgroup.procs`, "utf8").split("\n").filter(Boolean).map(Number);
  });
  return read.ok ? read.value.filter((pid) => pid !== process.pid) : [];
}

await main(process.argv[2] ?? "");
