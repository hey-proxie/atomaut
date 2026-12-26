/**
 * What happens to the units once they are written: the manager is reloaded, the new units are started or restarted, a window that ended on purpose is left alone, and a failed pass puts the previous text back.
 */
import type { UnitWrites } from "./unit-install-types.types.ts";
import { join } from "node:path";
import { startedByEnable, unitPrefix } from "./shipped-unit-texts-and-declarations.ts";
import { startAfresh } from "./forget-failures.ts";
import { handOverSocket } from "./socket-handover.ts";
import type { HandoverDependencies } from "./socket-handover.types.ts";
import { isEndedOnPurpose, type WindowEnd, unitState } from "./host-drift-findings-and-notes.ts";
import type { ReloadSeams, SocketFailure, SocketWrites, StartupSeams, SystemctlCall, UndoSeams, UnitStartSeams } from "./unit-startup-and-undo.types.ts";
import type { LineSink } from "./unit-node.types.ts";

/**
 * The end of an UNATTENDED pass (A11-354): the manager reads what was written, a unit that was not installed before is started, and a timer that was replaced while it ran is restarted
 * (`try-restart` does nothing to one that is stopped), because a timer keeps the schedule it started with. A running long-running service keeps its process until it is restarted, so the pass
 * ends by restarting each one whose process runs other code than the installed tool (`restartStaleLongRunning`, HEY-110); one that already runs it is left alone.
 * @param writes the units this pass wrote, fresh and changed
 * @param dependencies the seams the manager is asked with, and the installed directory
 * @returns why each socket that could not be handed over was not, with its file put back so that the next pass tries again
 */
export function reloadAndStart(writes: UnitWrites, dependencies: ReloadSeams): string[] {
  if (writes.fresh.length + writes.changed.length === 0) return [];
  return startWrittenOrUndo(writes, dependencies);
}

/**
 * Starts what a pass wrote, and puts the previous text back when the manager failed. The error is the caller's. A socket that failed is put back alone, so that it does not undo the other units.
 * @param writes the pass's writes, with the text each unit had before
 * @param dependencies the installed directory and the seams the manager and the files are used with
 * @returns why each socket that was put back failed
 */
function startWrittenOrUndo(writes: UnitWrites, dependencies: ReloadSeams): string[] {
  try {
    return startAndPutSocketsBack(writes, dependencies);
  } catch (error) {
    undoWrites(writes, dependencies);
    throw error;
  }
}

/** Starts what `writes` holds with `dependencies`, puts back the sockets that could not be handed over, and returns why each could not. */
function startAndPutSocketsBack(writes: UnitWrites, dependencies: ReloadSeams): string[] {
  const failed = startWritten(writes, dependencies);
  abandonSockets(failed, writes, dependencies);
  return failed.map(({ reason }) => reason);
}

/**
 * Puts each `failed` socket's file back as `writes` found it, and reloads the manager. One the pass installed is disabled first, so that no link to a removed file is left.
 * @param failed the sockets that could not be handed over
 * @param writes the pass's writes
 * @param writes.before the text each written unit had
 * @param dependencies the installed directory and the seams the manager and the files are used with
 */
function abandonSockets(failed: readonly SocketFailure[], { before }: UnitWrites, dependencies: ReloadSeams): void {
  if (failed.length === 0) return;
  for (const { socket } of failed) if (before.get(socket) === null) disableQuietly(socket, dependencies.systemctl);
  undoWrites({ before: new Map(failed.flatMap(({ socket }) => (before.has(socket) ? [[socket, before.get(socket)!]] : []))) }, dependencies);
  dependencies.systemctl(["daemon-reload"]);
}

/** Disables and stops `socket` through `systemctl`. Its failure is already being reported, so a second one is not. */
function disableQuietly(socket: string, systemctl: SystemctlCall): void {
  try {
    systemctl(["disable", "--now", socket]);
  } catch {
    return;
  }
}

/**
 * Reloads the manager, starts the units a pass wrote, hands over the sockets it changed, and restarts the timers it changed.
 * @param writes the units this pass wrote, fresh and changed
 * @param dependencies the installed directory and the seams the manager is asked with
 * @returns the sockets that could not be handed over
 */
function startWritten(writes: UnitWrites, dependencies: StartupSeams): SocketFailure[] {
  const { out = (text) => process.stdout.write(text), systemctl } = dependencies;
  const { fresh, changed } = writes;
  systemctl(["daemon-reload"]);
  const changedSockets = changed.filter((unit) => unit.endsWith(".socket"));
  const failed = startUnits([...fresh, ...changedSockets], dependencies, { changedSockets, unattendedFresh: fresh });
  restartTimers(changed.filter((unit) => unit.endsWith(".timer")), systemctl, out);
  return failed;
}

/**
 * Restarts each of `timers` if it was running, so that it runs the schedule the pass wrote, and says so through `out`.
 * @param timers the timers the pass rewrote
 * @param systemctl the manager's command
 * @param out where the line for each timer is said
 */
function restartTimers(timers: string[], systemctl: SystemctlCall, out: LineSink): void {
  for (const timer of timers) {
    startAfresh(["try-restart"], timer, systemctl);
    out(`restarted ${timer} if it was running, so that it runs the schedule written above\n`);
  }
}

/** What a pass knows of its sockets when it knows nothing: none was replaced, and no unit is unattended-fresh. */
const NO_SOCKET_WRITES: SocketWrites = { changedSockets: [] };

/**
 * `enable --now` each of `units` a timer or a long-running service, unless its window ended on purpose (#3484). A socket is handed over first, before the service that would otherwise bind its port
 * (`handOverSocket`).
 * @param units the units the pass wrote
 * @param dependencies the installed directory and the seams the units are started with
 * @param sockets what the pass knows of its sockets
 * @param sockets.changedSockets the sockets among them whose text the pass replaced
 * @param sockets.unattendedFresh the units an unattended pass installed for the first time
 * @returns the sockets that could not be handed over, which keeps no other unit from being started
 */
export function startUnits(units: string[], dependencies: StartupSeams, sockets: SocketWrites = NO_SOCKET_WRITES): SocketFailure[] {
  const { out = (text) => process.stdout.write(text), systemctl } = dependencies;
  const { changedSockets, unattendedFresh } = sockets;
  const started = units.filter((u) => startedByEnable(u, unitPrefix(dependencies)));
  const handover = { systemctl, out, keepStopped: unattendedFresh !== undefined, fresh: unattendedFresh ?? [] };
  const failed = started.filter((u) => u.endsWith(".socket")).flatMap((socket) => failureToHandOver(socket, { ...handover, changed: changedSockets.includes(socket) }));
  const nonSockets = started.filter((u) => !u.endsWith(".socket"));
  for (const unit of nonSockets) startUnit(unit, dependencies, out);
  return failed;
}

/** Hands over `socket` with `dependencies`, and gives why it could not be, or nothing. */
function failureToHandOver(socket: string, dependencies: HandoverDependencies): SocketFailure[] {
  try {
    handOverSocket(socket, dependencies);
    return [];
  } catch (error) {
    return [{ socket, reason: `could not hand the port over to ${socket}: ${String((error as Error)?.message ?? error)}` }];
  }
}

/**
 * Starts one unit `enable --now`, or says why its window ended and leaves it alone.
 * @param started the unit's file name
 * @param dependencies the seams the unit is read and started with
 * @param out where the pass says its lines
 */
function startUnit(started: string, dependencies: UnitStartSeams, out: LineSink): void {
  const ended = windowEndedOnPurpose(started, dependencies);
  if (ended !== null) {
    out(`SKIPPED ${started} -- its window ended (${ended.cause}, ${ended.ticks} ticks, ${ended.at}); arm it with shadow-window.ts --arm\n`);
    return;
  }
  startAfresh(["enable", "--now"], started, dependencies.systemctl);
  out(`enabled --now ${started}\n`);
}

/**
 * The window end the installer must NOT undo (#3484): the same reading `windowEndNotes` calls `EXPECTED DISABLED`, so the checker and the
 * installer cannot disagree about one unit. Only a timer systemd reports `disabled` WITH a `stop` row is declined: a timer disabled with no
 * record, or one whose stop a later marker superseded, is somebody's deliberate stop or a re-armed window and keeps `enable --now`, and an
 * enabled one is enabled again as before (idempotent, and what restarts one that is enabled but dead -- #1858).
 * @param unit the unit's file name
 * @param dependencies the seams `unitState` reads the unit with
 * @returns the window end the installer must not undo, or `null`
 */
function windowEndedOnPurpose(unit: string, dependencies: Parameters<typeof unitState>[1]): WindowEnd | null {
  const state = unitState(unit, dependencies);
  return isEndedOnPurpose(state) ? state.windowEnded ?? null : null;
}

/**
 * THE FILES ARE PUT BACK WHEN THE MANAGER FAILED AFTER THEM. A pass compares files and not the manager's state, so units that were written and never reloaded or started would look current
 * on the next run, which would then do nothing for ever. Putting the previous text back (or removing a unit that was not there) makes the next run write them again and try again; the
 * copy kept beside a replaced file stays. The error is the caller's.
 * @param writes the pass's writes, with the text each unit had before
 * @param writes.before the text each written unit had, or `null` when it had none
 * @param dependencies the installed directory and the seams that write and remove a unit
 * @param dependencies.installedDir the directory the units are in
 * @param dependencies.write writes a unit's text back
 * @param dependencies.rm removes a unit that was not there before
 */
function undoWrites({ before }: Pick<UnitWrites, "before">, { installedDir, write, rm }: UndoSeams): void {
  for (const [unit, previous] of before) {
    if (previous === null) rm(join(installedDir, unit), { force: true });
    else write(join(installedDir, unit), previous);
  }
}
