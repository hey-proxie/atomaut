// @ts-check
/** Which processes of a run a hold never stops. */
import type { RunProcess } from "../../host-readings/run-processes.types.ts";
import { keyOf } from "../command-keys.ts";

/**
 * The processes of each run that are never stopped: its pane's shell (a process of its own scopes, not a heavy command's, whose parent is outside them) and the agent (the shell's direct child). PURE.
 *
 * @param processes the processes of all runs
 */
export function guardedOf(processes: readonly RunProcess[]): Set<string> {
  const own = processes.filter(({ budget }) => !budget);
  const pids = new Set(own.map(({ unit, pid }) => `${unit}:${pid}`));
  const shells = own.filter(({ unit, ppid }) => !pids.has(`${unit}:${ppid}`));
  const shellPids = new Set(shells.map(({ unit, pid }) => `${unit}:${pid}`));
  const agents = own.filter(({ unit, ppid }) => shellPids.has(`${unit}:${ppid}`));
  return new Set([...shells, ...agents].map(keyOf));
}
