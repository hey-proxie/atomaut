// @ts-check
/** Stopping a process's unit, and what is said of the stop. */
import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import type { ProcessDependencies } from "../command.types.ts";
import { KILLED } from "../end-others.ts";
import type { ProcessMachine } from "../machine.types.ts";
import { readState, writeState } from "../record.ts";
import type { ProcessSpec, ProcessState } from "../record.types.ts";
import { hoursAndMinutes } from "../words.ts";
import { isLive } from "./live-units.ts";
import { RefusalError } from "./refusal.ts";
import type { Stopping } from "./stopping.types.ts";

/**
 * How much of the limit of `spec` is left at the clock of `machine`, in hours and minutes. PURE over that clock.
 * @param spec the process whose limit is read
 * @param machine the clock the limit is read from
 */
export function limitLeft(spec: ProcessSpec, machine: ProcessMachine): string {
  return hoursAndMinutes(Math.max(0, spec.deadline - machine.now()));
}

/**
 * Stop `unit`, whose process is in `dir`, over `deps`, and answer whether it lived and what its supervisor said of having to kill it. `stopped` is written first, so the supervisor and the board both take the end for the stop it is, and what stood before is put back when systemd refuses.
 * THROWS {@link RefusalError} when it still lives after.
 * @param dependencies the machine and the streams the command uses
 * @param unit the unit to stop
 * @param directory the folder of the process
 */
export async function stopUnit(dependencies: ProcessDependencies, unit: string, directory: string): Promise<Stopping> {
  const { machine } = dependencies;
  const before = readState(directory);
  if (before === null || !(await isLive(dependencies, unit))) return { wasLive: false, killed: "" };
  const stopped: ProcessState = { ...before, status: "stopped", at: machine.now(), detail: "" };
  writeState(directory, stopped);
  const asked = await attemptAsync(() => machine.stop(unit));
  if (asked.ok || !(await isLive(dependencies, unit))) return { wasLive: true, killed: killOf(readState(directory)) };
  writeState(directory, before);
  throw new RefusalError(`systemd did not stop it (${messageOf(asked.error)})`);
}

/** What `state` says of a kill, or "": a supervisor's last word of the command, written as the stop began, is none. PURE. */
const killOf = (state: ProcessState | null): string => (state?.detail === KILLED ? KILLED : "");
