/**
 * What happens to the units once they are written: the manager is reloaded, the new units are started or restarted, a window that ended on purpose is left alone, and a failed pass puts the previous text back.
 */
import type { UnitWrites } from "./unit-install-types.ts";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startedByEnable, type ShippedDeps, unitPrefix } from "./shipped-unit-texts-and-declarations.ts";
import { startAfresh } from "./forget-failures.ts";
import { handOverSocket } from "./socket-handover.ts";
import { endedOnPurpose, type WindowEnd, unitState } from "./host-drift-findings-and-notes.ts";

/**
 * The end of an UNATTENDED pass (A11-354): the manager reads what was written, a unit that was not installed before is started, and a timer that was replaced while it ran is restarted
 * (`try-restart` does nothing to one that is stopped), because a timer keeps the schedule it started with. A running long-running service keeps its process until it is restarted, so the pass
 * ends by restarting each one whose process runs other code than the installed tool (`restartStaleLongRunning`, HEY-110); one that already runs it is left alone.
 * @param writes the units this pass wrote, fresh and changed
 * @param units the units the release ships
 * @param deps the seams the manager is asked with, and the installed directory
 */
export function reloadAndStart(writes: UnitWrites, units: string[], deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; out?: (line: string) => void; write: typeof writeFileSync; rm: typeof rmSync; }): string[] {
  if (writes.fresh.length + writes.changed.length === 0) return units;
  startWrittenOrUndo(writes, deps);
  return units;
}

/**
 * Starts what a pass wrote, and puts the previous text back when the manager failed. The error is the caller's.
 * @param writes the pass's writes, with the text each unit had before
 * @param deps the installed directory and the seams the manager and the files are used with
 */
function startWrittenOrUndo(writes: UnitWrites, deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; out?: (line: string) => void; write: typeof writeFileSync; rm: typeof rmSync; }): void {
  try {
    startWritten(writes, deps);
  } catch (error) {
    undoWrites(writes, deps);
    throw error;
  }
}

/**
 * Reloads the manager, starts the units a pass wrote, hands over the sockets it changed, and restarts the timers it changed.
 * @param writes the units this pass wrote, fresh and changed
 * @param deps the installed directory and the seams the manager is asked with
 */
function startWritten(writes: UnitWrites, deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; out?: (line: string) => void; }): void {
  const { out = (text) => process.stdout.write(text), systemctl } = deps;
  const { fresh, changed } = writes;
  systemctl(["daemon-reload"]);
  const changedSockets = changed.filter((unit) => unit.endsWith(".socket"));
  startUnits([...fresh, ...changedSockets], deps, { changedSockets, unattendedFresh: fresh });
  for (const timer of changed.filter((unit) => unit.endsWith(".timer"))) {
    startAfresh(["try-restart"], timer, systemctl);
    out(`restarted ${timer} if it was running, so that it runs the schedule written above\n`);
  }
}

/** What a pass knows of the sockets it starts. */
type SocketWrites = Readonly<{
  /** The sockets whose text the pass replaced. */
  changedSockets: readonly string[];
  /** The units an unattended pass installed for the first time, or nothing for a person's install, which enables every service. */
  unattendedFresh?: readonly string[];
}>;

/**
 * `enable --now` each of `units` a timer or a long-running service, unless its window ended on purpose (#3484). A socket is handed over first, before the service that would otherwise bind its port
 * (`handOverSocket`).
 * @param units the units the pass wrote
 * @param deps the installed directory and the seams the units are started with
 * @param sockets what the pass knows of its sockets
 * @param sockets.changedSockets the sockets among them whose text the pass replaced
 * @param sockets.unattendedFresh the units an unattended pass installed for the first time
 */
export function startUnits(units: string[], deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; out?: (line: string) => void; }, { changedSockets, unattendedFresh }: SocketWrites = { changedSockets: [] }): void {
  const { out = (text) => process.stdout.write(text), systemctl } = deps;
  const started = units.filter((u) => startedByEnable(u, unitPrefix(deps)));
  const handover = { systemctl, out, keepStopped: unattendedFresh !== undefined, fresh: unattendedFresh ?? [] };
  for (const socket of started.filter((u) => u.endsWith(".socket"))) handOverSocket(socket, { ...handover, changed: changedSockets.includes(socket) });
  for (const unit of started.filter((u) => !u.endsWith(".socket"))) startUnit(unit, deps, out);
}

/**
 * Starts one unit `enable --now`, or says why its window ended and leaves it alone.
 * @param started the unit's file name
 * @param deps the seams the unit is read and started with
 * @param out where the pass says its lines
 */
function startUnit(started: string, deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; }, out: (line: string) => void): void {
  const ended = windowEndedOnPurpose(started, deps);
  if (ended !== null) {
    out(`SKIPPED ${started} -- its window ended (${ended.cause}, ${ended.ticks} ticks, ${ended.at}); arm it with shadow-window.ts --arm\n`);
    return;
  }
  startAfresh(["enable", "--now"], started, deps.systemctl);
  out(`enabled --now ${started}\n`);
}

/**
 * The window end the installer must NOT undo (#3484): the same reading `windowEndNotes` calls `EXPECTED DISABLED`, so the checker and the
 * installer cannot disagree about one unit. Only a timer systemd reports `disabled` WITH a `stop` row is declined: a timer disabled with no
 * record, or one whose stop a later marker superseded, is somebody's deliberate stop or a re-armed window and keeps `enable --now`, and an
 * enabled one is enabled again as before (idempotent, and what restarts one that is enabled but dead -- #1858).
 * @param unit the unit's file name
 * @param deps the seams `unitState` reads the unit with
 * @returns the window end the installer must not undo, or `null`
 */
function windowEndedOnPurpose(unit: string, deps: Parameters<typeof unitState>[1]): WindowEnd | null {
  const state = unitState(unit, deps);
  return endedOnPurpose(state) ? state.windowEnded ?? null : null;
}

/**
 * THE FILES ARE PUT BACK WHEN THE MANAGER FAILED AFTER THEM. A pass compares files and not the manager's state, so units that were written and never reloaded or started would look current
 * on the next run, which would then do nothing for ever. Putting the previous text back (or removing a unit that was not there) makes the next run write them again and try again; the
 * copy kept beside a replaced file stays. The error is the caller's.
 * @param writes the pass's writes, with the text each unit had before
 * @param writes.before the text each written unit had, or `null` when it had none
 * @param deps the installed directory and the seams that write and remove a unit
 * @param deps.installedDir the directory the units are in
 * @param deps.write writes a unit's text back
 * @param deps.rm removes a unit that was not there before
 */
function undoWrites({ before }: UnitWrites, { installedDir, write, rm }: { installedDir: string; write: typeof writeFileSync; rm: typeof rmSync }): void {
  for (const [unit, previous] of before) {
    if (previous === null) rm(join(installedDir, unit), { force: true });
    else write(join(installedDir, unit), previous);
  }
}
