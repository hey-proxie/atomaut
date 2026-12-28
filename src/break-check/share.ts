/** The host's cores and memory for break-check: taken from `atomaut budget run`, which starts break-check again with them. */
import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attemptAsync } from "../lib/attempt.ts";
import { CORES_ENV, JOBS_ENV, MEMORY_ENV, RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { BYTES_PER_GB } from "../ticket-mode/jobserver/budget.ts";
import { BREAK_CHECK_LEASE } from "../ticket-mode/jobserver/lease-parts.ts";
import type { CopyShare, Granted, ShareWait, Waited, Wanted } from "./index.types.ts";

const MOST_JOBS = 4;
/** What one run is booked at: a run of the tests peaks near 1.5 GB at most, far under its limit, which only a fault reaches. */
const NEEDED_BYTES = 1.5 * BYTES_PER_GB;
const STOPPED_EXIT = 130;
const LOOK_MS = 500;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** Where the part that `budget run` started writes that it has its share and its suite slot. */
export const MARKER_ENV = "ATOMAUT_BREAK_CHECK_GRANTED";

/** The cores `environment` says are held: those a wide run started with, else the jobs of its share, and one with none. PURE. */
export const heldJobs = (environment: NodeJS.ProcessEnv): number => Number(environment[CORES_ENV] ?? environment[JOBS_ENV] ?? 1);

/** What Python 3.13 and later answers `os.cpu_count()` with. */
const PYTHON_CPUS_ENV = "PYTHON_CPU_COUNT";

/** The share of each of `copies` runs that are under way at once, of the cores `environment` says break-check holds (one with no share), so that the quotas add up to no more than what is held. PURE. */
export const copyShare = (environment: NodeJS.ProcessEnv, copies: number): CopyShare => shareOfQuota(environment, Math.floor((100 * heldJobs(environment)) / copies));

/** The share of a copy held to `quotaPercent` of one core: the CPU quota of its scope, and what it is told. A `PYTHON_CPU_COUNT` the caller set, not the one `budget run` did in `environment`, is left as it is. PURE. */
export function shareOfQuota(environment: NodeJS.ProcessEnv, quotaPercent: number): CopyShare {
  const jobs = String(Math.max(1, Math.floor(quotaPercent / 100)));
  const python = environment[PYTHON_CPUS_ENV];
  const isOurs = python === undefined || python === environment[JOBS_ENV];
  return { quotaPercent, told: { [JOBS_ENV]: jobs, ...(isOurs ? { [PYTHON_CPUS_ENV]: jobs } : {}) } };
}

const neededBytes = (memoryBytes: number): number => Math.min(memoryBytes, NEEDED_BYTES);

export const isInsideBudget = (environment: NodeJS.ProcessEnv): boolean => environment[RUN_ENV] !== undefined || environment[JOBS_ENV] !== undefined;

/**
 * The runs at once a share allows: its jobs, but no more than its memory holds of what each needs, and at least one. With no share, one. PURE.
 * @param environment what `budget run` set
 * @param memoryBytes the memory limit of one run
 * @param most the most runs at once that are asked for
 */
export function jobsFor(environment: NodeJS.ProcessEnv, memoryBytes: number, most: number = MOST_JOBS): number {
  const jobs = heldJobs(environment);
  const fits = environment[MEMORY_ENV] === undefined ? jobs : Math.floor(Number(environment[MEMORY_ENV]) / neededBytes(memoryBytes));
  return Math.max(1, Math.min(jobs, fits, most));
}

/** Start `break-check` with `argv` again under `atomaut budget run`, for `most` runs at once limited to `memoryBytes` each, waiting at most `waitMs` for the share. */
export async function underBudget(argv: readonly string[], { memoryBytes, most }: Wanted, waitMs: number): Promise<Granted> {
  const directory = await mkdtemp(join(tmpdir(), "break-check-share-"));
  const command = budgetArguments(memoryBytes, [process.execPath, binPath(), "break-check", ...argv], most);
  const granted = await attemptAsync(() => startUnderBudget(command, join(directory, "granted"), waitMs));
  await rm(directory, { recursive: true, force: true });
  if (!granted.ok) throw granted.error;
  return granted.value;
}

/** The `budget run` that starts `command` again with room for what `most` runs limited to `memoryBytes` need. PURE. */
export const budgetArguments = (memoryBytes: number, command: readonly string[], most: number = MOST_JOBS): string[] =>
  ["budget", "run", `--name=${BREAK_CHECK_LEASE}`, "--elastic", `--jobs=${most}`, "--min-jobs=1", `--memory=${neededBytes(memoryBytes) * most}`, "--", ...command];

const binPath = (): string => fileURLToPath(new URL("../bin.ts", import.meta.url));

/** Run `bin.ts` with `command`, and say how it went: it ran, the host gave nothing in `waitMs` (no `marker` was written), or the budget gave no share. */
async function startUnderBudget(command: readonly string[], marker: string, waitMs: number): Promise<Granted> {
  const child = spawn(process.execPath, [binPath(), ...command], { env: { ...process.env, [MARKER_ENV]: marker }, stdio: "inherit", detached: true });
  const waiting = giveUpAfter(waitMs, marker, child.pid!);
  const exit = await forwardedExit(child);
  clearInterval(waiting.look);
  return grantedOf({ ...exit, isBusy: waiting.isBusy(), isGranted: await isThere(marker) });
}

/** How the part under `budget run` went, by its `code`, whether it `isStopped`, `isBusy` or `isGranted`. A stop asked before it had its share is an end, never a reason to run without one. PURE. */
export function grantedOf({ code, isStopped, isBusy, isGranted }: Waited): Granted {
  if (isStopped) return { kind: "ran", code: isGranted ? code : STOPPED_EXIT };
  if (isBusy) return { kind: "busy" };
  return isGranted ? { kind: "ran", code } : { kind: "refused" };
}

/** The exit code of `child`, which has a group of its own and is sent the signals this process gets, and whether there was one. */
async function forwardedExit(child: ChildProcess): Promise<Readonly<Pick<Waited, "code" | "isStopped">>> {
  let isStopped = false;
  const forward = (signal: NodeJS.Signals): void => {
    isStopped = true;
    signalGroup(child.pid!, signal);
  };
  for (const signal of SIGNALS) process.on(signal, forward);
  const code = await new Promise<number>((done) => child.once("exit", (exit) => done(exit ?? 1)));
  for (const signal of SIGNALS) process.off(signal, forward);
  return { code, isStopped };
}

/** End the group of `pid` when `marker` is not written within `waitMs`. */
function giveUpAfter(waitMs: number, marker: string, pid: number): ShareWait {
  const since = Date.now();
  let isBusy = false;
  const look = setInterval(async () => {
    if (isBusy || Date.now() - since < waitMs || (await isThere(marker))) return;
    isBusy = true;
    signalGroup(pid, "SIGTERM");
  }, LOOK_MS);
  return { look, isBusy: () => isBusy };
}

async function isThere(path: string): Promise<boolean> {
  const found = await attemptAsync(() => access(path));
  return found.ok;
}

/** Send `signal` to the group of `pid`, when it is still there. */
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
