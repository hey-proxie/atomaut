/**
 * Usage: `node src/suite-slots/suite-slot-hold.ts low -- <command>` runs a typecheck behind the board, `node src/suite-slots/suite-slot-hold.ts report [--hours <n>]` reads who held the suite slots
 *
 * EVERY TEST RUN TAKES A SLOT FROM ITS OWN CONFIG (HEY-55). `runUnderSlot` (`src/suite-slots/suite-slots.ts`) holds a slot for a command it starts, so only the callers that used it were
 * limited, and a bare `rstest run` was not. Every suite loads one of the two rstest configs, whoever starts it, so they call `holdSuiteSlot`, which holds a slot for the process
 * that is already running.
 */
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";

import { isNamedFilesRun } from "./named-files.ts";
import { admitSuite } from "./parked-lease.ts";
import type { Admission } from "./parked-lease.types.ts";
import type { Hold, HoldRequest, LowRun, SlotRelease } from "./suite-slot-hold.types.ts";
import { endHolder, startNamedWatch, takeSlot } from "./suite-slot-hold-program/holder-process.ts";
import { lowerPriorityOrFree, requireIdleClass } from "./suite-slot-hold-program/own-priority.ts";
import { reportHours, slotReport } from "./suite-slot-hold-program/slot-report.ts";
import { labelWithTicket, recordRun, slotHeldByAncestor } from "./suite-slot-record.ts";
import { NAMED_RUN, SLOT_ENV } from "./suite-slot-record/slot-folder.ts";
import { END_GRACE_MS, IDLE_MS, isInsideSlot, MAX_HOLD_MS, oneLine, recordWait, requiredTools, SLOT_DIR_MODE, slotDirectory, WAIT_POLL_MS, WAIT_REPORT_MS } from "./suite-slots-program.ts";
import { IONICE_CLASS, NICE_LEVEL } from "./suite-slots-program/holder-terms.ts";
import { SuiteSlotRefusalError } from "./suite-slots-program/refusal.ts";
import { runAsIs } from "./suite-slots-program/run-as-is.ts";

const NOTHING_HELD: SlotRelease = async () => {};
/** Whether `release` gives up a slot that this process took: not where it is on a runner, or inside a slot already. */
export const isOwnSlot = (release: SlotRelease): boolean => release !== NOTHING_HELD;
const NOT_LINUX = "suite-slots: not on Linux, so no host suite slot is taken (A11-513)\n";
const USAGE = "usage: node src/suite-slots/suite-slot-hold.ts low -- <command> [args...]   (at low priority, in no slot)\n"
  + "       node src/suite-slots/suite-slot-hold.ts report [--hours <n>]         (who held the slots)\n";

/**
 * Hold one of the host's suite slots for THIS process until it ends or gives it up with what this answers, once the suite may start (`parked-lease.ts`), and lower its priority, which stays lowered. The processes it starts afterwards inherit both.
 * A run of a few named test files takes no slot and waits for none, but has the same priority, ceiling and idle end.
 * It does nothing when `request` is on a runner (`CI` set), inside a slot already (also one an ancestor holds, whatever `env` says: HEY-506), or `rstest list`, which runs no test.
 *
 * @throws {SuiteSlotRefusalError} when `flock`, `nice` or `ionice` is missing, or the slot cannot be taken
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
    throw new SuiteSlotRefusalError(`suite-slots: the slot directory ${directory} cannot be made (${(error as Error).message}), so this suite is NOT being run`);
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
  if (!(error instanceof SuiteSlotRefusalError)) throw error;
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
