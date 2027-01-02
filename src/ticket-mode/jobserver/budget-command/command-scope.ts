// @ts-check
/** Which run `budget run` is in, and the scope its command gets. */
import { RUN_SCOPE } from "../../host-memory/reading.ts";
import { unitNameOfCgroup } from "../../run-scope/commands-limit.ts";
import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import type { Scope } from "../budget-command.types.ts";
import type { CommandDependencies } from "../index.types.ts";
import { capArguments, capOf, verbatimArguments } from "../leased-command/command-cap.ts";

/**
 * The unit of the run `dependencies` is in, or null for none. A pane `openCappedTerminal` opened names it in `env`, and an empty name means no run. A reviewer's pane names none, so its `cgroup` is asked.
 */
export function runUnitOf({ env, cgroup }: CommandDependencies): string | null {
  const named = env[RUN_UNIT_ENV];
  if (named !== undefined) return named || null;
  return RUN_SCOPE.exec(unitNameOfCgroup(cgroup() ?? ""))?.[1] ?? null;
}

/**
 * The scope a command of `dependencies` in the run `unit` gets, or null for none: outside a run, where the board would not see it and herdr's restart would stop a person's command, and where `systemd-run` makes no scope. A
 * `systemd-run` that refuses a cap on a scope (systemd before 253 takes no `OOMPolicy` there) still makes the scope, uncapped.
 */
export async function scopeFor(dependencies: CommandDependencies, unit: string | null): Promise<Scope | null> {
  if (unit === null) return null;
  const name = scopeName(dependencies, unit);
  const isCapped = await dependencies.canScope(capArguments(capOf(0)));
  if (!isCapped && !(await dependencies.canScope([]))) return null;
  return { name, isCapped, verbatim: await verbatimArguments(dependencies.canScope) };
}

/** The name of the scope a command of the run `unit` gets: the unit, then the time `now` and this process's `pid`. */
const scopeName = ({ now, pid }: CommandDependencies, unit: string): string => `${unit}-cmd-${now()}${pid}.scope`;
