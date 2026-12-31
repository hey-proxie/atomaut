/**
 * One try at a slot: the command started under `flock`, and how the run ends.
 *
 * **A SLOT IS A LOCK FILE THE KERNEL HOLDS, AND IT ONLY RECORDS A SUITE THAT RUNS (HEY-552).** `flock(1)` takes an advisory lock on `slot-<n>.lock` and it is kept for as long as the command that
 * inherited it lives. A holder that is killed, however it is killed, releases it with no clean-up: that is why this is a lock and not a counter file, which a SIGKILL would leave
 * at "held" forever. Nothing here writes a number that has to be put back. There is no highest number: whether a suite may start is its LEASE's to say (`parked-lease.ts`), and a suite that may takes the lowest slot
 * that is free.
 *
 * **THE LOCK TRAVELS WITH THE COMMAND AND NOT WITH THIS PROCESS.** The command is `exec`ed by a shell that took the lock on its own fd (`HOLDER_SCRIPT`), so the process holding the lock IS
 * the suite, a signal this module forwards reaches the suite, and killing this wrapper's parent does not free a slot a suite is still using.
 */
import { EndOnSignal } from "../suite-slot-end.ts";
import { lockFileOf,SLOT_ENV } from "../suite-slot-record/slot-folder.ts";
import type { CloseHolderInput, Closing, SlotAttempt, SpawnedHolder, StartedHolder, TryOnceOptions, TryOutcome } from "../suite-slots.types.ts";
import { endedStatus, exitStatus, signalStatus } from "./exit-status.ts";
import { CONFLICT_EXIT, IONICE_CLASS, NICE_LEVEL, REFUSED_EXIT } from "./holder-terms.ts";
import { SuiteSlotRefusalError } from "./refusal.ts";

/**
 * What runs in place of the command, as `sh`: open the slot's lock file on fd 9 and take `flock` on it (`flock -n 9`, so a held slot is exit 200 and nothing else happens), record who
 * holds the slot (read by a waiter), say "held" on fd 3 (the one thing that tells the parent the command started, which no exit code can), close fd 3 so the command does not inherit it,
 * and `exec` the command under `nice` and `ionice`. **THE LOCK IS ON THE OPEN FILE DESCRIPTION, WHICH THE `exec`ED COMMAND KEEPS**, so the process holding the slot IS the command: a signal
 * sent to it reaches the suite, and the slot is freed by the command's death and by nothing else. (`flock <file> <command>` forks, and the parent that a SIGTERM reaches is not the suite.)
 * Positional: lock file, since, label, flock, nice, level, ionice, class.
 */
const HOLDER_SCRIPT = String.raw`lock="$1"; since="$2"; label="$3"; flock="$4"; nice="$5"; level="$6"; ionice="$7"; class="$8"; shift 8
exec 9>>"$lock" || exit ${REFUSED_EXIT}
"$flock" --nonblock --conflict-exit-code ${CONFLICT_EXIT} 9 || exit $?
printf '%s\t%s\t%s\n' "$$" "$since" "$label" > "$lock"
echo held >&3
exec 3>&-
exec "$nice" -n "$level" "$ionice" -c "$class" "$@"`;

/**
 * One try at slot `index`: start the command under `flock` and, if the slot was free, run it to its end.
 * `onStart` is called once, when the command has started in the slot, and answers what is called when it has closed. A signal this process gets while the command runs ends the command and
 * everything it started (HEY-244), and the status is never 0.
 * @param options the slot tried (`index`), the `tools` (`flock`, `nice`, `ionice`), the slot directory `dir`, the command with its `args` and `label`, `since` when the wait began, the `env` and `cwd` it runs in,
 * its `output`, the `onStart` callback, the `interrupts`, where the run's words are `write`n and what `start`s the holder's shell
 * @returns how the try ended
 */
export function trySlotOnce(options: TryOnceOptions): Promise<TryOutcome> {
  const { index, tools, dir, command, args, label, since, env, cwd, output, onStart, interrupts, write, start } = options;
  const lockFile = lockFileOf(dir, index);
  return new Promise((settle, fail) => holdSlot({
    lockFile, since, label, tools, command, args, env, index, cwd, output, onStart, interrupts, write, start, settle, fail,
  }));
}

function holdSlot(attempt: SlotAttempt): void {
  const { child, started } = spawnHolder(attempt);
  const ending = new EndOnSignal(child, attempt.write);
  const stopListening = attempt.interrupts.during((signal) => ending.end(signal));
  child.on("error", (cause) => {
    stopListening();
    attempt.fail(new SuiteSlotRefusalError(`suite-slots: could not start /bin/sh: ${cause.message}`));
  });
  child.on("close", (code, signal) => closeHolder({ attempt, started, ending, stopListening, code, signal }));
}

function spawnHolder({ lockFile, since, label, tools, command, args, env, index, cwd, output, onStart, start }: SlotAttempt): SpawnedHolder {
  const started: StartedHolder = {};
  const child = start("/bin/sh", ["-c", HOLDER_SCRIPT, "suite-slot",
    lockFile, String(since), label, tools.flock, tools.nice, String(NICE_LEVEL), tools.ionice, String(IONICE_CLASS), command, ...args],
  { cwd, env: { ...env, [SLOT_ENV]: String(index) }, stdio: [output, output, output, "pipe"] });
  child.stdio[3]?.on("data", () => {
    if (started.close !== undefined) return;
    started.close = onStart(child.pid as number);
  });
  return { child, started };
}

function closeHolder({ attempt, started, ending, stopListening, code, signal }: CloseHolderInput): void {
  stopListening();
  const status = exitStatus(code, signal);
  const signalled = ending.finish();
  const overran = started.close?.() ?? false;
  if (started.close !== undefined) return attempt.settle({ held: true, status: closedStatus({ status, signalled, overran }) });
  if (signalled !== null || code === CONFLICT_EXIT) return attempt.settle({ held: false });
  return attempt.fail(new SuiteSlotRefusalError(`suite-slots: taking the slot ended with ${signal ?? code} before the command started (lock ${attempt.lockFile}), so nothing ran and no slot was taken`));
}

/** The status of the run of a command that `closing` says closed (its `status`, `signalled` and `overran`): never 0 for one that a signal or the ceiling ended. */
function closedStatus(closing: Closing): number {
  if (closing.signalled !== null) return closing.status || signalStatus(closing.signalled);
  return closing.overran ? endedStatus(closing.status) : closing.status;
}
