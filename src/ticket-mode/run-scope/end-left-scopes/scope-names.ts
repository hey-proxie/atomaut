// @ts-check
/** What the name of a scope of the runs' slice says: its unit, its time, and whether it is a run's or a command's. */

import type { ScopeName } from "./scope-names.types.ts";

/** A run scope's name: its unit and the time (ms) it was made. */
const RUN_SCOPE = /^(agent-org-run-[^-]+)-(\d+)\.scope$/;

/** A command scope's name: its unit and what `atomaut budget run` made it of, the time in ms (13 digits) and then its pid. `atomaut break-check` names the scope of each of its runs the same way, and marks it. */
const COMMAND_SCOPE = /^(agent-org-run-[^-]+)-cmd-(\d{13})\d*(?:-break-check)?\.scope$/;

/** The unit and the time in the `name` of a scope of the runs' slice, or null for a name that is neither a run's nor a command's. PURE. */
export function nameOf(name: string): ScopeName | null {
  const command = COMMAND_SCOPE.exec(name);
  if (command !== null) return { unit: command[1], time: Number(command[2]), command: true };
  const run = RUN_SCOPE.exec(name);
  return run === null ? null : { unit: run[1], time: Number(run[2]), command: false };
}
