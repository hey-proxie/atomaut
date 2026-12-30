// @ts-check
/**
 * `atomaut budget share --running=<n> [--jobs=<n>]` (HEY-291): how many jobs a command run under `budget run --elastic` may have under way now.
 *
 * STDOUT IS ONE WHOLE NUMBER OF AT LEAST 1 whenever it is inside a `budget run`, since a script sizes its pool by it. A board that does not answer says the jobs the command started with: a board falls silent on an
 * overloaded host, where a grown number would be wrong.
 *
 * THE COMMAND'S MEMORY CAP RISES FIRST (HEY-294): a lease that grew is raised in its scope before the larger number is said, and the cap is never lowered. It follows what the command is allowed for each job, not what is booked (HEY-446).
 */
import { attempt, attemptAsync } from "../../../lib/attempt.ts";
import { isRecord } from "../../../lib/values/is-record.ts";
import { JOBS_ENV, RUN_ENV, SHARE_ENV } from "../budget-arguments.ts";
import type { CommandDependencies, ShareTold } from "../index.types.ts";
import { raiseCap } from "../leased-command/command-cap.ts";
import { onConnection } from "./budget-share.ts";
import type { GrantedShare, ShareRequest } from "./budget-share-verb.types.ts";

/** The answer of `budget share` over `dependencies`, for the items `running` and the most `jobs` it can use from now on; the command checked that `--running` is there and that it is inside a run. */
export async function shareVerb(dependencies: CommandDependencies, { running, jobs }: ShareRequest): Promise<number> {
  const told = toldOf(dependencies.env[SHARE_ENV]);
  if (told === null) return fixed(dependencies);
  const asked = await attemptAsync(() => onConnection(dependencies, (client) => client.share({ ...told, running, ...(jobs !== undefined && { jobs }) })));
  if (asked.ok && asked.value.ok) return resized(dependencies, told, asked.value);
  const why = asked.ok ? `board refused: ${asked.value.reason}` : "board not answering";
  return say(dependencies, told.startedJobs, `${why}: the ${told.startedJobs} you started with`);
}

/** Say over `dependencies` the `jobs` of the board's answer and its `reason`, once the cap of `scope` holds its `memoryBytes`, or `allowedPerJobBytes` for each job when that is more; when the cap cannot rise, say no more than the `startedJobs`. */
async function resized(dependencies: CommandDependencies, { scope, startedJobs, allowedPerJobBytes = 0 }: ShareTold, { jobs, memoryBytes, reason }: GrantedShare): Promise<number> {
  const stuck = scope === undefined ? null : await raiseCap(dependencies, scope, Math.max(memoryBytes, Math.round(jobs * allowedPerJobBytes)));
  if (stuck === null || jobs <= startedJobs) return say(dependencies, jobs, reason);
  return say(dependencies, startedJobs, `the memory cap could not be raised (${stuck}): the ${startedJobs} you started with`);
}

/** Whether `environment` is that of a command inside a `budget run`. PURE. */
export const isUnderRun = (environment: NodeJS.ProcessEnv): boolean => environment[RUN_ENV] !== undefined || environment[JOBS_ENV] !== undefined;

/** A run whose lease is fixed keeps the jobs it was given, which `dependencies` has in its environment. */
const fixed = (dependencies: CommandDependencies): number => say(dependencies, Number(dependencies.env[JOBS_ENV]) || 1, `this lease is fixed (budget run without --elastic): the ${JOBS_ENV} you started with`);

/** Say `jobs` on the stdout of `dependencies` and `why` on its stderr. */
function say(dependencies: CommandDependencies, jobs: number, why: string): number {
  dependencies.err(`budget: ${why}`);
  dependencies.out(String(jobs));
  return 0;
}

/** What `text`, the value of {@link SHARE_ENV}, tells; null when it is none. PURE. */
function toldOf(text: string | undefined): ShareTold | null {
  if (text === undefined) return null;
  const read = attempt(() => JSON.parse(text) as unknown);
  return read.ok && isRecord(read.value) && Number.isSafeInteger(read.value.startedJobs) ? (read.value as ShareTold) : null;
}
