/**
 * A RUN THAT WILL TAKE A SUITE SLOT ASKS FOR ITS CORES FIRST (HEY-546, `docs/adr/0042-cores-first-then-the-suite-slot.md`). Outside a `budget run` a command has one core and no lease the board could widen, so a
 * whole test run starts itself again under `atomaut budget run`. The part that starts says so in a marker file, which tells a budget that refused from a command that failed.
 *
 * EVERY SUITE LOADS THIS, so it imports only the light modules of the jobserver.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { attemptAsync } from "../lib/attempt.ts";
import { present } from "../lib/present.ts";
import { JOBS_ENV, RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { connectJobserver } from "../ticket-mode/jobserver/socket/client.ts";
import { ticketStateDirectoryOf } from "../ticket-mode/jobserver/ticket-state-directory.ts";
import type { Granted, LeasedStart, Marking, SendSignal, ShareWait, Waited } from "./leased-start.types.ts";
import { isNamedFilesRun, isRstestRun } from "./named-files.ts";
import { slotHeldByAncestor } from "./suite-slot-record.ts";
import { SLOT_ENV, slotDirectory } from "./suite-slot-record/slot-folder.ts";

/** Where a run that started itself again under `budget run` writes that it has started. */
export const STARTED_ENV = "ATOMAUT_LEASED_START";

const STOPPED_EXIT = 130;
/** An exit status past this is 128 plus the number of the signal that ended the command. */
const SIGNAL_EXIT_BASE = 128;
const LOOK_MS = 500;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** How often, and how far apart, a socket that does not answer is tried: a board that restarts is back by then. */
const CONNECT_TRIES = 10;
const RETRY_MS = 1000;
const SILENT = `suite-slots: the board's jobserver did not answer in ${(CONNECT_TRIES * RETRY_MS) / 1000} s, so this run goes on without a lease\n`;
const REFUSED = "suite-slots: the budget gave this run no lease, so it goes on without one\n";

export const isInsideBudget = (environment: NodeJS.ProcessEnv): boolean => environment[RUN_ENV] !== undefined || environment[JOBS_ENV] !== undefined;

/** Have a one-shot rstest run that is a suite (`named-files.ts`), with the word `run` or without, which `argv` is, start again under a lease and end this process with its status; any other run goes on. */
export async function leaseSuiteRun(argv: readonly string[] = process.argv): Promise<void> {
  if (!isRstestRun(argv) || isNamedFilesRun(argv)) return;
  const status = await startLeased({ name: "suite" });
  if (status !== null) process.exit(status);
}

/**
 * Run the command of `request`, this very command unless one is named, under a lease of the board, and answer its exit status. Null when the caller is to go on itself: it is inside a budget run or a slot, it is on a
 * runner or off Linux, there is no board, or the budget gave nothing and the request names no `refusal`.
 */
export async function startLeased(request: LeasedStart): Promise<number | null> {
  const { env: environment = process.env, write = toStderr, start = startUnderBudget } = request;
  await acknowledgeStart(environment);
  if (!wantsLease(environment, request.platform ?? process.platform) || !(await isBoardAnswering(request))) return null;
  const granted = await start(leaseArguments(request), { markerEnv: STARTED_ENV, env: environment });
  if (granted.kind === "ran") return granted.code;
  const { refusal } = request;
  write(refusal?.said ?? REFUSED);
  return refusal?.code ?? null;
}

const toStderr = (text: string): void => void process.stderr.write(text);

/** Tell the run that started this one under `budget run`, in `environment`, that it did, and let no process this one starts say it again. */
async function acknowledgeStart(environment: NodeJS.ProcessEnv): Promise<void> {
  const marker = environment[STARTED_ENV];
  if (marker === undefined) return;
  Reflect.deleteProperty(environment, STARTED_ENV);
  await writeFile(marker, "");
}

/** Whether a run with `environment` on `platform` has no lease and no slot yet, and may have both. */
function wantsLease(environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  const isElsewhere = platform !== "linux" || Boolean(environment.CI);
  if (isElsewhere || isInsideBudget(environment) || environment[SLOT_ENV] !== undefined) return false;
  return slotHeldByAncestor(slotDirectory(environment)) === null;
}

/** Whether there is a board to ask for the run of `request`: no socket file means there is no budget tool, and a socket that stays silent is said so. */
async function isBoardAnswering(request: LeasedStart): Promise<boolean> {
  const { env: environment = process.env, write = toStderr } = request;
  const socket = jobserverSocket(ticketStateDirectoryOf(environment));
  if (!(await isThere(socket))) return false;
  const isAnswering = await isAnsweringInTime(socket, request);
  if (!isAnswering) write(SILENT);
  return isAnswering;
}

/** Whether `socket` takes a connection within the tries, each made by `connect` and spaced by `pause`. */
async function isAnsweringInTime(socket: string, { connect = connectJobserver, pause = sleep }: LeasedStart): Promise<boolean> {
  for (let tried = 1; tried <= CONNECT_TRIES; tried += 1) {
    if (tried > 1) await pause(RETRY_MS);
    if (await isTaken(socket, connect)) return true;
  }
  return false;
}

/** Whether `connect` gets a connection to `socket`, which is closed again. */
async function isTaken(socket: string, connect: NonNullable<LeasedStart["connect"]>): Promise<boolean> {
  const connected = await attemptAsync(() => connect(socket));
  if (connected.ok) connected.value.close();
  return connected.ok;
}

/** The `budget run` of the lease `name` for `command`, this one by default: a suite's, at half the machine's `cores`, which starts on the least a suite may and is served in turn (HEY-552). */
function leaseArguments({ name, cpus: cores = cpus().length, command = thisCommand() }: LeasedStart): string[] {
  const jobs = Math.max(1, Math.floor(cores / 2));
  return ["budget", "run", `--name=${name}`, "--suite", "--own-jobs", `--jobs=${jobs}`, "--", ...command];
}

const thisCommand = (): string[] => [process.execPath, ...process.execArgv, ...process.argv.slice(1)];

const binPath = (): string => fileURLToPath(new URL("../bin.ts", import.meta.url));

/** Run `bin.ts` with `command`, marked as `marking` says, and say how it went: it ran, the host gave nothing in its time (no marker was written), or the budget gave no share. */
export async function startUnderBudget(command: readonly string[], marking: Marking): Promise<Granted> {
  const directory = await mkdtemp(join(tmpdir(), "budget-start-"));
  const started = await attemptAsync(() => startMarked(command, join(directory, "granted"), marking));
  await rm(directory, { recursive: true, force: true });
  if (!started.ok) throw started.error;
  return started.value;
}

/**
 * {@link startUnderBudget} of `command`, whose marker is the file `marker`, named to it in `markerEnv` of `environment`, waited for at most `waitMs`.
 * Only a run with a limit is put in a group of its own, which giving it up ends whole. One with no limit stays in the caller's: what ends the caller's group ends it too, and it keeps the terminal.
 */
async function startMarked(command: readonly string[], marker: string, { markerEnv, env: environment = process.env, waitMs = Infinity }: Marking): Promise<Granted> {
  const isApart = waitMs !== Infinity;
  const child = spawn(process.execPath, [binPath(), ...command], { env: { ...environment, [markerEnv]: marker }, stdio: "inherit", detached: isApart });
  const waiting = giveUpAfter(waitMs, marker, child);
  const exit = await forwardedExit(child, isApart ? (signal) => signalGroup(child, signal) : (signal) => void child.kill(signal));
  clearInterval(waiting.look);
  return grantedOf({ ...exit, isBusy: waiting.isBusy(), isGranted: await isThere(marker) });
}

/** How the part under `budget run` went, by its `code`, whether it `isStopped`, `isBusy` or `isGranted`. A stop before it had its share, asked here, or answered by it as a signal's status (130 is also what a lost output answers), is an end, never a reason to run without one. PURE. */
export function grantedOf({ code, isStopped, isBusy, isGranted }: Waited): Granted {
  if (isStopped) return { kind: "ran", code: isGranted ? code : STOPPED_EXIT };
  if (isBusy) return { kind: "busy" };
  return isGranted || code > SIGNAL_EXIT_BASE ? { kind: "ran", code } : { kind: "refused" };
}

/** The exit code of `child`, which `send` gives the signals this process gets, and whether there was one. One that a signal ended answers as a stop, whoever sent it. */
async function forwardedExit(child: ChildProcess, send: SendSignal): Promise<Readonly<Pick<Waited, "code" | "isStopped">>> {
  let isStopped = false;
  const forward = (signal: NodeJS.Signals): void => {
    isStopped = true;
    send(signal);
  };
  for (const signal of SIGNALS) process.on(signal, forward);
  const code = await new Promise<number>((done) => child.once("exit", (exit) => done(exit ?? STOPPED_EXIT)));
  for (const signal of SIGNALS) process.off(signal, forward);
  return { code, isStopped };
}

/** End the group of `child` when `marker` is not written within `waitMs`. */
function giveUpAfter(waitMs: number, marker: string, child: ChildProcess): ShareWait {
  const since = Date.now();
  let isBusy = false;
  const look = setInterval(async () => {
    if (isBusy || Date.now() - since < waitMs || (await isThere(marker))) return;
    isBusy = true;
    signalGroup(child, "SIGTERM");
  }, LOOK_MS);
  return { look, isBusy: () => isBusy };
}

async function isThere(path: string): Promise<boolean> {
  const found = await attemptAsync(() => access(path));
  return found.ok;
}

/** Send `signal` to the group of the child `pid`, when it is still there. */
function signalGroup({ pid }: ChildProcess, signal: NodeJS.Signals): void {
  try {
    process.kill(-present(pid, "the process number of the budget run"), signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
