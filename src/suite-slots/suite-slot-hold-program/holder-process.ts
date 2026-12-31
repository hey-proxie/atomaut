/**
 * The shell that holds a slot for the process that started it: taking the lowest free one, watching a run of named files, and ending the holder.
 *
 * THE LOCK IS HELD BY A SHELL THAT WATCHES ITS CALLER, because Node has no `flock`. The kernel releases it when the shell exits, and the shell exits when the caller does, whatever
 * ends the caller. A caller still running at `MAX_HOLD_MS` is ended by that shell (HEY-147).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";

import { WATCH_SCRIPT,watchArguments } from "../hold-ceiling.ts";
import type { FreeSlot, Hold } from "../suite-slot-hold.types.ts";
import { isSlotLocked } from "../suite-slot-record.ts";
import { HOLDER_NAME, lockFileOf, NAMED_RUN } from "../suite-slot-record/slot-folder.ts";
import { CONFLICT_EXIT, REFUSED_EXIT } from "../suite-slots-program/holder-terms.ts";
import { SuiteSlotRefusalError } from "../suite-slots-program/refusal.ts";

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
 * End `holder` and wait until it has exited. Its slot is free once no process has the lock open any more: an ending that the watch had begun keeps it until what the caller started
 * is ended (`WATCH_SCRIPT`). One that has ended already sends no other `exit`.
 */
export async function endHolder(holder: ChildProcess): Promise<void> {
  if (holder.exitCode !== null || holder.signalCode !== null) return;
  holder.ref();
  const exited = once(holder, "exit");
  holder.kill("SIGKILL");
  await exited;
}

/** The lowest slot of `hold` that is free, taken for this process: there is no highest number, so it never waits (HEY-552). One shown held is passed with nothing started. */
export async function takeSlot(hold: Hold): Promise<FreeSlot> {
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
 * @throws {SuiteSlotRefusalError} when it cannot be started
 */
export async function startNamedWatch(hold: Hold): Promise<ChildProcess> {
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
    holder.on("error", (cause) => fail(new SuiteSlotRefusalError(`suite-slots: could not start /bin/sh: ${cause.message}`)));
    holder.on("close", (code, signal) => (code === CONFLICT_EXIT ? settle(null) : fail(notTaken(signal === null ? code : signal, lockFile))));
  });
}

/** The refusal for a holder of `lockFile` that ended with `ending`, neither holding the slot nor finding it held. */
function notTaken(ending: NodeJS.Signals | number | null, lockFile: string): SuiteSlotRefusalError {
  return new SuiteSlotRefusalError(`suite-slots: taking the slot ended with ${ending} (lock ${lockFile}), so nothing ran and no slot was taken`);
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
