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
import { setTimeout as sleep } from "node:timers/promises";

import { bookBeforeTry, slotLease } from "./parked-lease.ts";
import type { SlotLease } from "./parked-lease.types.ts";
import type { FreeSlot, Hold, HoldRequest, LeaseSteps, LowRun, SlotRelease, SlotReportOptions, StopWaiting, TakenSlot, WaitSteps } from "./suite-slot-hold.types.ts";
import { SlotLooks } from "./suite-slot-looks.ts";
import { HOLDER_NAME, IDLE_ENDS_LOG, labelWithTicket, lockedSlots, lockFileOf, OVERRUNS_LOG, recordRun, RUNS_LOG, runsOutsideSlot, SLOT_ENV, slotHeldByAncestor, WAITS_LOG } from "./suite-slot-record.ts";
import { CONFLICT_EXIT, END_GRACE_MS, IDLE_MS, IONICE_CLASS, isInsideSlot, MAX_HOLD_MS, NICE_LEVEL, oneLine, recordWait, REFUSED_EXIT, requiredTools, runAsIs, SLOT_COUNT, SLOT_DIR_MODE, slotDirectory, span, SuiteSlotRefusal, WAIT_POLL_MS, WAIT_REPORT_MS, waitReport, WATCH_SCRIPT, watchArguments } from "./suite-slots-program.ts";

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

/**
 * Hold one of the host's suite slots for THIS process until it ends or gives it up with what this answers, waiting for one if all are held, and lower its priority, which stays lowered. The processes it starts afterwards inherit both.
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
  const held = slotHeldByAncestor(request.dir ?? slotDirectory(environment), SLOT_COUNT);
  if (held === null) return holdSlot(holdOf(request, environment, write));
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
 * Take a slot for `hold`, lower the priority, and only then say in its `env` that this process is inside one.
 *
 * A CONFIG THAT THROWS IS LOADED AGAIN, in this process, and the loader drops the first error (HEY-346): a refusal that left {@link SLOT_ENV}
 * set let that second load run the suite at normal priority, and one that left the slot held made it wait for itself.
 */
async function holdSlot(hold: Hold): Promise<SlotRelease> {
  const { slotDir, write, env } = hold;
  requireIdleClass(hold.tools.ionice);
  const lease = slotLease(env, { directories: [slotDir, slotDirectory({})], slots: SLOT_COUNT, write });
  return underLease(hold, lease);
}

/** {@link holdUnder} of `hold` under `lease`, which is let go however it ends: a wait that ends without a slot must not leave it parked. */
async function underLease(hold: Hold, lease: SlotLease | null): Promise<SlotRelease> {
  try {
    return await holdUnder(hold, lease);
  } finally {
    lease?.drop();
  }
}

/** {@link holdSlot} under `lease`, which is parked while `hold` waits for a slot and booked again before it takes one. */
async function holdUnder(hold: Hold, lease: SlotLease | null): Promise<SlotRelease> {
  const { slotDir, label, write, env } = hold;
  const { index, waited, holder } = await takeSlot(hold, lease);
  await freeWhenEnded(hold.signal, holder);
  await lowerPriorityOrFree(hold.tools.ionice, holder);
  env[SLOT_ENV] = String(index);
  if (waited !== null) recordWait({ slotDir, index, waited, label, at: Date.now(), write });
  recordRun({ slotDir, slot: index, slots: SLOT_COUNT, pid: process.pid, label, at: Date.now(), write });
  return releaseOf(env, holder);
}

/** What gives up the slot `holder` has, and no longer says in `environment` that this process is inside one. */
function releaseOf(environment: Hold["env"], holder: ChildProcess): SlotRelease {
  return async () => {
    Reflect.deleteProperty(environment, SLOT_ENV);
    await endHolder(holder);
  };
}

/** A slot that `holder` got as `signal` ended the wait is freed, and the signal's reason thrown. */
async function freeWhenEnded(signal: AbortSignal | undefined, holder: ChildProcess): Promise<void> {
  if (!signal?.aborted) return;
  await endHolder(holder);
  signal.throwIfAborted();
}

/** Refused before queueing when `ionice` cannot set the class at all: the second load would otherwise wait for a slot again, only to be refused again. */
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

/** The slot `hold` gets for this process. It says what `runUnderSlot` says while it waits, and has `lease` parked meanwhile. */
async function takeSlot(hold: Hold, lease: SlotLease | null): Promise<TakenSlot> {
  const wait = waitReport({ slotDir: hold.slotDir, slots: SLOT_COUNT, write: hold.write, reportMs: WAIT_REPORT_MS, now: Date.now, label: hold.label });
  const looks = new SlotLooks({ directory: hold.slotDir, flock: hold.tools.flock });
  const dropLease = (): void => lease?.drop();
  hold.signal?.addEventListener("abort", dropLease);
  const stopWaiting: StopWaiting = () => {
    hold.signal?.removeEventListener("abort", dropLease);
    wait.taken();
    looks.stop();
  };
  return waitedSlot({ say: async () => { wait.say(); await lease?.park(); }, book: () => bookBeforeTry(lease, looks, SLOT_COUNT), waited: () => wait.waited(), stop: stopWaiting }, hold, looks);
}

/** {@link firstFreeSlot} of `hold`, as `looks` allows, with how long it was waited for, by `steps`, which are stopped however it ends. */
async function waitedSlot(steps: WaitSteps, hold: Hold, looks: SlotLooks): Promise<TakenSlot> {
  try {
    return { ...(await firstFreeSlot(steps, hold, looks)), waited: steps.waited() };
  } finally {
    steps.stop();
  }
}

/** The first slot of `hold` that is free, one round of `looks` after another, saying by `steps` that all are held, until its signal ends the wait. */
async function firstFreeSlot(steps: LeaseSteps, hold: Hold, looks: SlotLooks): Promise<FreeSlot> {
  let taken = await takeFreeSlot(hold, looks);
  while (taken === null) taken = await takeFreeSlotAfter(steps, hold, looks);
  return taken;
}

/** One poll of a wait with `steps`: say that all are held, pause, and try the slots of `hold` again once the cores are booked, as `looks` allows. */
async function takeFreeSlotAfter(steps: LeaseSteps, hold: Hold, looks: SlotLooks): Promise<FreeSlot | null> {
  await steps.say();
  await sleep(hold.pollMs, undefined, { signal: hold.signal });
  const isBooked = await steps.book();
  hold.signal?.throwIfAborted();
  return isBooked ? takeFreeSlot(hold, looks) : null;
}

/** Try each slot of `hold` once that `looks` does not know to be held: the one taken, or null when all are held. */
async function takeFreeSlot(hold: Hold, looks: SlotLooks): Promise<FreeSlot | null> {
  for (let index = 0; index < SLOT_COUNT; index += 1) {
    const holder = await looks.attempt(index, () => startHolder(hold, index));
    if (holder) return { index, holder };
  }
  return null;
}

/** Start a holder of `hold` on slot `index`: the holder when it holds the slot, null when another process does. */
function startHolder(hold: Hold, index: number): Promise<ChildProcess | null> {
  const lockFile = lockFileOf(hold.slotDir, index);
  const holder = spawnHolder(hold, index);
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
 * Spawn the holder of slot `index`, with what `hold` says of the run. It has a process group of its own: a Ctrl-C to the caller's group must not free the slot before the caller has
 * ended. It writes to the caller's stderr, so that whoever reads the run reads why it was ended.
 */
function spawnHolder(hold: Hold, index: number): ChildProcess {
  const { label, tools, env, slotDir, maxHoldMs, idleMs, graceMs } = hold;
  const watched = watchArguments({ pid: process.pid, slot: index, slotDir, label, since: Date.now(), maxHoldMs, idleMs, graceMs });
  const positional = [lockFileOf(slotDir, index), tools.flock, ...watched];
  return spawn("/bin/sh", ["-c", HOLD_SCRIPT, HOLDER_NAME, ...positional], { env, detached: true, stdio: ["ignore", "ignore", "inherit", "pipe"] });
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
 * Whether every slot of this host is held now, so that a test run started by a process with `environment` would wait.
 * @param environment the environment of the process that would start the test run
 */
export function allSlotsHeld(environment: Record<string, string | undefined> = process.env): boolean {
  if (environment.CI || isInsideSlot(environment)) return false;
  const directory = slotDirectory(environment);
  return slotHeldByAncestor(directory, SLOT_COUNT) === null && lockedSlots(directory, Array.from({ length: SLOT_COUNT }, (_, index) => index)) === SLOT_COUNT;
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

/** The lines about the `records` of `overruns.log`: how many runs were ended, and each. */
function overrunLines(records: string[][]): string[] {
  const each = records.map((fields) => `ended at the ceiling: ${fields[0]}, pid ${fields[1]}, slot ${fields[3]}, \`${fields[4]}\``);
  return [`runs ended at the ceiling: ${records.length}`, ...each];
}

/** The lines about the `records` of `idle-ends.log`: how many runs were ended for doing nothing, and each. */
function idleLines(records: string[][]): string[] {
  const each = records.map((fields) => `ended idle: ${fields[0]}, pid ${fields[1]}, slot ${fields[3]}, \`${fields[4]}\``);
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
