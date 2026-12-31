// @ts-check
/**
 * `budget run`: what it is refused for, before a lease is asked for.
 *
 * A `run` inside a `run` is REFUSED at once (HEY-223): each level is a live process waiting on its child, so a child that re-launches itself under `run` grew a chain without bound (537 levels, 1,078 processes, the host
 * unreachable). The child is told it is inside a run by `ATOMAUT_BUDGET_RUN=<pid>:<name>`.
 */
import { JOBS_ENV, RUN_ENV } from "../budget-arguments.ts";
import type { BudgetRequest, CommandDependencies } from "../index.types.ts";
import { runShared } from "./held-run.ts";
import { REFUSED_EXIT, usage } from "./replies.ts";
import { sharedOf } from "./shared-scope.ts";

/** `budget run`, over `dependencies`: take a share for what `request` names, run its command with it, and give the share back when it ends. */
export async function run(dependencies: CommandDependencies, request: BudgetRequest): Promise<number> {
  const { name, command } = request;
  if (name === undefined || name === "" || command.length === 0) return usage(dependencies, "run needs --name=<what> and a command after --");
  const clash = clashOf(request);
  if (clash !== null) return usage(dependencies, clash);
  const outer = outerRun(dependencies.env);
  if (outer !== null) return nested(dependencies, outer);
  return runShared(dependencies, await sharedOf(dependencies, request, name));
}

/** Why the flags of `request`, its `elastic`, `single`, `wide` and `suite`, do not go together, or null. PURE. */
function clashOf({ elastic, single, wide, suite }: BudgetRequest): string | null {
  if (elastic && single) return "--elastic and --single do not go together: a single process has no items to ask between";
  const isResized = elastic || single;
  if (suite === true && isResized) return "--suite goes with neither --elastic nor --single";
  return wide === true && isResized ? "--wide goes with neither --elastic nor --single" : null;
}

/** How the `budget run` that `environment` is inside is named (` <name> (pid <N>)`), or null when it is inside none. A parent of an earlier release set only `JOBS_ENV`. PURE. */
function outerRun(environment: NodeJS.ProcessEnv): string | null {
  const marker = environment[RUN_ENV];
  if (marker !== undefined) {
    const colon = marker.indexOf(":");
    return colon === -1 ? ` (${RUN_ENV}=${marker})` : ` ${marker.slice(colon + 1)} (pid ${marker.slice(0, colon)})`;
  }
  return environment[JOBS_ENV] === undefined ? null : ` (${JOBS_ENV} is set)`;
}

/** Say on the stderr of `dependencies` that the `run` is inside the run `outer` names, and may not start. */
function nested(dependencies: CommandDependencies, outer: string): number {
  dependencies.err(`budget run: already inside budget run${outer}; the child must not re-launch itself`);
  return REFUSED_EXIT;
}
