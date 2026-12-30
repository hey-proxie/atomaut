/**
 * Usage: `node src/suite-slots/suite-slot-hold.ts low -- <command>` runs a typecheck behind the board, `node src/suite-slots/suite-slot-hold.ts report [--hours <n>]` reads who held the suite slots
 *
 * EVERY TEST RUN TAKES A SLOT FROM ITS OWN CONFIG (HEY-55). `runUnderSlot` (`src/suite-slots/suite-slots.ts`) holds a slot for a command it starts, so only the callers that used it were
 * limited, and a bare `rstest run` was not. Every suite loads one of the two rstest configs, whoever starts it, so they call `holdSuiteSlot`, which holds a slot for the process
 * that is already running.
 *
 * THE LOCK IS HELD BY A SHELL THAT WATCHES ITS CALLER, because Node has no `flock`. The kernel releases it when the shell exits, and the shell exits when the caller does, whatever
 * ends the caller. A caller still running at `MAX_HOLD_MS` is ended by that shell (HEY-147).
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { getPriority, setPriority } from "node:os";
import { join } from "node:path";

import { isNamedFilesRun } from "./named-files.ts";
import { admitSuite } from "./parked-lease.ts";
import type { Admission } from "./parked-lease.types.ts";
import type { FreeSlot, Hold, HoldRequest, LowRun, SlotRelease, SlotReportOptions } from "./suite-slot-hold.types.ts";
import { isSlotLocked, labelWithTicket, recordRun, runsOutsideSlot, slotHeldByAncestor } from "./suite-slot-record.ts";
import { HOLDER_NAME, IDLE_ENDS_LOG, lockFileOf, NAMED_RUN, OVERRUNS_LOG, RUNS_LOG, SLOT_ENV, WAITS_LOG } from "./suite-slot-record/slot-folder.ts";
import { END_GRACE_MS, IDLE_MS, isInsideSlot, MAX_HOLD_MS, oneLine, recordWait, requiredTools, SLOT_DIR_MODE, slotDirectory, span, WAIT_POLL_MS, WAIT_REPORT_MS, WATCH_SCRIPT, watchArguments } from "./suite-slots-program.ts";
import { CONFLICT_EXIT, IONICE_CLASS, NICE_LEVEL, REFUSED_EXIT } from "./suite-slots-program/holder-terms.ts";
import { SuiteSlotRefusal } from "./suite-slots-program/refusal.ts";
import { runAsIs } from "./suite-slots-program/run-as-is.ts";

const MAX_NICE = 19;
const MS_PER_HOUR = 3_600_000;
const DEFAULT_REPORT_HOURS = 24;
const NOTHING_HELD: SlotRelease = async () => {};
/** Whether `release` gives up a slot that this process took: not where it is on a runner, or inside a slot already. */
export const isOwnSlot = (release: SlotRelease): boolean => release !== NOTHING_HELD;
const NOT_LINUX = "suite-slots: not on Linux, so no host suite slot is taken (A11-513)\n";
const USAGE = "usage: node src/suite-slots/suite-slot-hold.ts low -- <command> [args...]   (at low priority, in no slot)\n"
  + "       node src/suite-slots/suite-slot-hold.ts report [--hours <n>]         (who held the slots)\n";

/**
 * As `sh`: take `flock` on fd 9, record the CALLER as the holder, say "held" on fd 3, then stay until the caller is gone ({@link WATCH_SCRIPT}). Positional: lock file, flock, then
 * what that script takes.
 */
const HOLD_SCRIPT = String.raw`lock="$1"; flock="$2"; shift 2
exec 9>>"$lock" || exit ${REFUSED_EXIT}
"$flock" --nonblock --conflict-exit-code ${CONFLICT_EXIT} 9 || exit $?
printf '%s\t%s\t%s\n' "$1" "$2" "$3" > "$lock"
echo held >&3
exec 3>&-
${WATCH_SCRIPT}`;

/** {@link HOLD_SCRIPT} with no lock, for a run of named test files, which takes no slot: say "held", then watch the caller, for the ceiling and the idle end. */
const NAMED_SCRIPT = `echo held >&3
exec 3>&-
${WATCH_SCRIPT}`;

/**
 * Hold one of the host's suite slots for THIS process until it ends or gives it up with what this answers, once the suite may start (`parked-lease.ts`), and lower its priority, which stays lowered. The processes it starts afterwards inherit both.
 * A run of a few named test files takes no slot and waits for none, but has the same priority, ceiling and idle end.
 * It does nothing when `request` is on a runner (`CI` set), inside a slot already (also one an ancestor holds, whatever `env` says: HEY-506), or `rstest list`, which runs no test.
 *
 * @throws {SuiteSlotRefusal} when `flock`, `nice` or `ionice` is missing, or the slot cannot be taken
 * @throws the reason of `request.signal` when that ends the wait
 */
export async function holdSuiteSlot(request: HoldRequest): Promise<SlotRelease> {
  const { env: environment = process.env, platform = process.platform, write = (text: string) => process.stderr.write(text) } = request;
  if (environment.CI || isInsideSlot(environment) || process.argv[2] === "list") return NOTHING_HELD;
  if (platform !== "linux") {
    write(NOT_LINUX);
    return NOTHING_HELD;
  }
  const held = slotHeldByAncestor(request.dir ?? slotDirectory(environment));
  if (held === null) return (isNamedFilesRun(request.argv ?? process.argv) ? holdNamed : holdSlot)(holdOf(request, environment, write));
  environment[SLOT_ENV] = String(held);
  return NOTHING_HELD;
}

/**
 * `request` with its defaults, the caller's `environment` and `write`, the tools found and the slot directory made.
 * @param request what the config passes
 * @param environment the caller's environment
 * @param write where the run says what it does
 */
function holdOf(request: HoldRequest, environment: Hold["env"], write: Hold["write"]): Hold {
  const { pollMs = WAIT_POLL_MS, maxHoldMs = MAX_HOLD_MS, idleMs = IDLE_MS, graceMs = END_GRACE_MS, signal } = request;
  const tools = requiredTools(environment);
  const slotsDirectory = request.dir ?? slotDirectory(environment);
  makeSlotDirectory(slotsDirectory);
  return { label: oneLine(labelWithTicket(request.label, environment)), env: environment, write, pollMs, maxHoldMs, idleMs, graceMs, signal, tools, slotDir: slotsDirectory };
}

function makeSlotDirectory(directory: string): void {
  try {
    mkdirSync(directory, { recursive: true, mode: SLOT_DIR_MODE });
  } catch (error) {
    throw new SuiteSlotRefusal(`suite-slots: the slot directory ${directory} cannot be made (${(error as Error).message}), so this suite is NOT being run`);
  }
}

/**
 * Take a slot for `hold` once its suite may start, lower the priority, and only then say in its `env` that this process is inside one.
 *
 * A CONFIG THAT THROWS IS LOADED AGAIN, in this process, and the loader drops the first error (HEY-346): a refusal that left {@link SLOT_ENV}
 * set let that second load run the suite at normal priority, and one that left the slot held made it wait for itself.
 */
async function holdSlot(hold: Hold): Promise<SlotRelease> {
  requireIdleClass(hold.tools.ionice);
  const { slotDir: directory, env: environment, label, write, pollMs, signal } = hold;
  const admission = await admitSuite({ env: environment, dir: directory, label, write, pollMs, signal, reportMs: WAIT_REPORT_MS });
  return await holdOrEnd(hold, admission);
}

/** {@link holdAdmitted} of `hold`, which ends the `admission` when no slot is got. */
async function holdOrEnd(hold: Hold, admission: Admission): Promise<SlotRelease> {
  try {
    return await holdAdmitted(hold, admission);
  } catch (error) {
    admission.release();
    throw error;
  }
}

/** Take the slot of `hold` once `admission` let the suite start. */
async function holdAdmitted(hold: Hold, admission: Admission): Promise<SlotRelease> {
  const { slotDir: directory, label, write, env: environment } = hold;
  const { index, holder } = await takeSlot(hold);
  await freeWhenEnded(hold.signal, holder);
  await lowerPriorityOrFree(hold.tools.ionice, holder);
  environment[SLOT_ENV] = String(index);
  const waited = admission.waited();
  admission.taken();
  if (waited !== null) recordWait({ slotDir: directory, index, waited, label, at: Date.now(), write });
  recordRun({ slotDir: directory, slot: index, pid: process.pid, label, at: Date.now(), write });
  return releaseOf(environment, holder, admission.release);
}

/** Watch this process, the run of a few named test files that `hold` describes, which takes no slot, and lower its priority. */
async function holdNamed(hold: Hold): Promise<SlotRelease> {
  const { tools, env: environment } = hold;
  requireIdleClass(tools.ionice);
  const holder = await startNamedWatch(hold);
  await lowerPriorityOrFree(tools.ionice, holder);
  environment[SLOT_ENV] = NAMED_RUN;
  return releaseOf(environment, holder, nothingToEnd);
}

/** What ends nothing: a run of named files asked for no turn. */
function nothingToEnd(): void {}

/** What gives up what `holder` has, then calls `ended`, and no longer says in `environment` that this process is inside a slot. */
function releaseOf(environment: Hold["env"], holder: ChildProcess, ended: Admission["release"]): SlotRelease {
  return async () => {
    Reflect.deleteProperty(environment, SLOT_ENV);
    await endHolder(holder);
    ended();
  };
}

/** A slot that `holder` got as `signal` ended the wait is freed, and the signal's reason thrown. */
async function freeWhenEnded(signal: AbortSignal | undefined, holder: ChildProcess): Promise<void> {
  if (!signal?.aborted) return;
  await endHolder(holder);
  signal.throwIfAborted();
}

/** Refused before queueing when `ionice` cannot set the class at all: the second load would otherwise wait to start its suite again, only to be refused again. */
function requireIdleClass(ionice: string): void {
  setIdleClass(ionice, ["/bin/sh", "-c", ":"]);
}

/** {@link lowerPriority} with `ionice`, and when it throws, the slot `holder` has is free before the same error is thrown on. */
async function lowerPriorityOrFree(ionice: string, holder: ChildProcess): Promise<void> {
  try {
    lowerPriority(ionice);
  } catch (error) {
    await endHolder(holder);
    throw error;
  }
}

/** End `holder` and wait until it has exited, which is when the kernel has freed its slot. One that has ended already sends no other `exit`. */
async function endHolder(holder: ChildProcess): Promise<void> {
  if (holder.exitCode !== null || holder.signalCode !== null) return;
  holder.ref();
  const exited = once(holder, "exit");
  holder.kill("SIGKILL");
  await exited;
}

/** The lowest slot of `hold` that is free, taken for this process: there is no highest number, so it never waits (HEY-552). One shown held is passed with nothing started. */
async function takeSlot(hold: Hold): Promise<FreeSlot> {
  let index = 0;
  let holder: ChildProcess | null = null;
  while (holder === null) holder = await tryFreeSlot(hold, index++);
  return { index: index - 1, holder };
}

/** A holder of slot `index` for `hold`, or null when another process holds the slot. */
async function tryFreeSlot(hold: Hold, index: number): Promise<ChildProcess | null> {
  hold.signal?.throwIfAborted();
  return isSlotLocked(hold.slotDir, index) ? null : await startHolder(hold, index);
}

/** Start a holder of `hold` on slot `index`: the holder when it holds the slot, null when another process does. */
function startHolder(hold: Hold, index: number): Promise<ChildProcess | null> {
  const lockFile = lockFileOf(hold.slotDir, index);
  const holder = spawnHolder(hold, [HOLD_SCRIPT, lockFile, hold.tools.flock], index);
  return saidHeld(holder, lockFile);
}

/**
 * Start the watch of the run of named test files that `hold` describes.
 *
 * @throws {SuiteSlotRefusal} when it cannot be started
 */
async function startNamedWatch(hold: Hold): Promise<ChildProcess> {
  const holder = spawnHolder(hold, [NAMED_SCRIPT], NAMED_RUN);
  const held = await saidHeld(holder, "none");
  if (held === null) throw notTaken(CONFLICT_EXIT, "none");
  return held;
}

/** `holder`, once it has said it holds; null when it found the lock of `lockFile` held by another process. */
function saidHeld(holder: ChildProcess, lockFile: string): Promise<ChildProcess | null> {
  return new Promise((settle, fail) => {
    holder.stdio[3]?.once("data", () => {
      keepUntilExit(holder);
      settle(holder);
    });
    holder.on("error", (cause) => fail(new SuiteSlotRefusal(`suite-slots: could not start /bin/sh: ${cause.message}`)));
    holder.on("close", (code, signal) => (code === CONFLICT_EXIT ? settle(null) : fail(notTaken(signal === null ? code : signal, lockFile))));
  });
}

/** The refusal for a holder of `lockFile` that ended with `ending`, neither holding the slot nor finding it held. */
function notTaken(ending: NodeJS.Signals | number | null, lockFile: string): SuiteSlotRefusal {
  return new SuiteSlotRefusal(`suite-slots: taking the slot ended with ${ending} (lock ${lockFile}), so nothing ran and no slot was taken`);
}

/**
 * Spawn the holder of `hold` in `slot`: the shell runs `script` with `positional`, then what the watch is told of the run. It has a process group of its own: a Ctrl-C to the caller's group must not free the slot before the caller has
 * ended. It writes to the caller's stderr, so that whoever reads the run reads why it was ended.
 */
function spawnHolder(hold: Hold, [script, ...positional]: readonly [string, ...string[]], slot: number | typeof NAMED_RUN): ChildProcess {
  const { label, env, slotDir, maxHoldMs, idleMs, graceMs } = hold;
  const watched = watchArguments({ pid: process.pid, slot, slotDir, label, since: Date.now(), maxHoldMs, idleMs, graceMs });
  return spawn("/bin/sh", ["-c", script, HOLDER_NAME, ...positional, ...watched], { env, detached: true, stdio: ["ignore", "ignore", "inherit", "pipe"] });
}

/** Let this process end while `holder` runs, and end `holder` with it, so that a normal exit frees the slot at once. */
function keepUntilExit(holder: ChildProcess): void {
  holder.unref();
  holder.stdio[3]?.destroy();
  const end = (): void => void holder.kill("SIGKILL");
  process.once("exit", end);
  holder.once("exit", () => void process.removeListener("exit", end));
}

/**
 * Lower the priority of every thread this process has, with `ionice` for the disk: Linux keeps niceness and the I/O class per thread, and a thread or process started later takes
 * its starter's. `ionice` goes first: its class can be set again by the config's second load, but a niceness is added to, and this process may not take it back.
 */
function lowerPriority(ionice: string): void {
  const threads = readdirSync("/proc/self/task").map(Number);
  setIdleClass(ionice, ["-p", ...threads.map(String)]);
  for (const thread of threads) setPriority(thread, Math.min(MAX_NICE, getPriority(thread) + NICE_LEVEL));
}

/**
 * Put `target`, the threads or the command `ionice` is given, in the suites' I/O class.
 *
 * @throws {SuiteSlotRefusal} when `ionice` fails or cannot be started
 */
function setIdleClass(ionice: string, target: string[]): void {
  const result = spawnSync(ionice, ["-c", String(IONICE_CLASS), ...target], { encoding: "utf8" });
  if (result.status === 0) return;
  const why = result.error?.message ?? result.stderr.trim();
  throw new SuiteSlotRefusal(`suite-slots: \`ionice\` failed (${why}), so this suite is NOT being run at normal I/O priority`);
}

/** The CLI, answering the exit code of what `argv` asks for. */
export async function main(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === "low" && rest[0] === "--" && rest[1] !== undefined) return runLowOrRefuse(rest[1], rest.slice(2));
  const hours = sub === "report" ? reportHours(rest) : null;
  if (hours === null) {
    process.stderr.write(USAGE);
    return 2;
  }
  process.stdout.write(slotReport({ dir: slotDirectory(), hours }));
  return 0;
}

async function runLowOrRefuse(command: string, arguments_: string[]): Promise<number> {
  try {
    return await runLow({ command, args: arguments_ });
  } catch (error) {
    return refused(error);
  }
}

/** The exit code 1 for a run that was refused, after printing why; an `error` that is not a refusal is thrown again. */
function refused(error: unknown): number {
  if (!(error instanceof SuiteSlotRefusal)) throw error;
  process.stderr.write(`${error.message}\n`);
  return 1;
}

/**
 * Run `command` with its `args` at the suites' priority, in no slot, and resolve with its status. On a runner (`CI` in `environment`), off Linux (`platform`), or inside a slot, which
 * already has that priority, it runs as it is.
 * @param options the command, its arguments, the environment and the platform
 * @param options.command the command to run
 * @param options.args its arguments
 * @param options.env the environment it runs in
 * @param options.platform the platform the run is on
 */
export function runLow({ command, args, env: environment = process.env, platform = process.platform }: LowRun): Promise<number> {
  const output = "inherit";
  if (platform !== "linux" || environment.CI || isInsideSlot(environment)) return runAsIs({ command, args, env: environment, output });
  const { nice, ionice } = requiredTools(environment);
  return runAsIs({ command: nice, args: ["-n", String(NICE_LEVEL), ionice, "-c", String(IONICE_CLASS), command, ...args], env: environment, output });
}

/**
 * The hours `report` was asked for by its arguments, or null for arguments it does not know.
 * @param arguments_ the arguments after `report`
 */
function reportHours(arguments_: string[]): number | null {
  if (arguments_.length === 0) return DEFAULT_REPORT_HOURS;
  const [flag, value, ...more] = arguments_;
  const isKnown = flag === "--hours" && more.length === 0;
  return isKnown && Number(value) > 0 ? Number(value) : null;
}

/** What the last `hours` show of the slots in `directory`, from what each run recorded when it took one, and the test runs and typechecks that hold none now. */
export function slotReport({ dir: directory, hours }: SlotReportOptions): string {
  const since = Date.now() - hours * MS_PER_HOUR;
  const outsideNow = runsOutsideSlot().map((run) => `outside a slot: pid ${run.pid}, nice ${run.nice}, \`${oneLine(run.command)}\``);
  const recorded = [...runLines(recordsSince(directory, RUNS_LOG, since)), waitLine(recordsSince(directory, WAITS_LOG, since)), ...overrunLines(recordsSince(directory, OVERRUNS_LOG, since)), ...idleLines(recordsSince(directory, IDLE_ENDS_LOG, since))];
  return [`suite slots in ${directory}, the last ${hours} h`, ...recorded, ...outsideNow, ""].join("\n");
}

/** The lines about the `records` of `runs.log`. */
function runLines(records: string[][]): string[] {
  const counts = records.map((fields) => ({ held: Number(fields[3]), all: Number(fields[3]) + Number(fields[4]) }));
  return [
    `slotted runs: ${counts.length}`,
    `most slots held at one moment: ${Math.max(0, ...counts.map(({ held }) => held))}`,
    `most suites at one moment, with those outside a slot: ${Math.max(0, ...counts.map(({ all }) => all))} (read at each slotted run's start)`,
  ];
}

/** The line about the `records` of `waits.log`. */
function waitLine(records: string[][]): string {
  const waits = records.map((fields) => Number(fields[3]));
  const longest = waits.length === 0 ? "" : `, the longest ${span(Math.max(...waits))}`;
  return `runs that waited: ${waits.length}${longest}`;
}

/** How the `slot` column of an ended run reads. */
const slotWords = (slot: string): string => (slot === NAMED_RUN ? "no slot (named files)" : `slot ${slot}`);

/** The lines about the `records` of `overruns.log`: how many runs were ended, and each. */
function overrunLines(records: string[][]): string[] {
  const each = records.map((fields) => `ended at the ceiling: ${fields[0]}, pid ${fields[1]}, ${slotWords(fields[3])}, \`${fields[4]}\``);
  return [`runs ended at the ceiling: ${records.length}`, ...each];
}

/** The lines about the `records` of `idle-ends.log`: how many runs were ended for doing nothing, and each. */
function idleLines(records: string[][]): string[] {
  const each = records.map((fields) => `ended idle: ${fields[0]}, pid ${fields[1]}, ${slotWords(fields[3])}, \`${fields[4]}\``);
  return [`runs ended idle: ${records.length}`, ...each];
}

/** The tab-separated lines of the log `name` in `directory` whose time, the first field, is at or after `since`. */
function recordsSince(directory: string, name: string, since: number): string[][] {
  const lines = logText(join(directory, name)).split("\n").filter(Boolean);
  return lines.map((line) => line.split("\t")).filter(([at]) => Date.parse(at) >= since);
}

/** The log at `path`, empty when nothing has been written to it. */
function logText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "";
  }
}
