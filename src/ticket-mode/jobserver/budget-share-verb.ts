// @ts-check
/**
 * `atomaut budget share --running=<n> [--jobs=<n>]` (HEY-291): how many jobs a command run under `budget run --elastic` may have under way now.
 *
 * STDOUT IS ONE WHOLE NUMBER OF AT LEAST 1 whenever it is inside a `budget run`, since a script sizes its pool by it. A board that does not answer says the jobs the command started with: a board falls silent on an
 * overloaded host, where a grown number would be wrong.
 */
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { isRecord } from "../../lib/is-record.ts";
import { type BudgetRequest, JOBS_ENV, RUN_ENV, SHARE_ENV } from "./budget-args.ts";
import type { CommandDeps } from "./budget-host.ts";
import { onConnection } from "./budget-share.ts";
import type { ShareAsk } from "./desk.ts";

/** What `budget run --elastic` tells its command of its lease, in {@link SHARE_ENV}. */
export type ShareTold = Omit<ShareAsk, "running" | "jobs">;

/** The answer of `budget share` over `deps`, for the items `running` and the most `jobs` it can use from now on; the command checked that `--running` is there and that it is inside a run. */
export async function shareVerb(deps: CommandDeps, { running, jobs }: BudgetRequest & Readonly<{ running: number }>): Promise<number> {
  const told = toldOf(deps.env[SHARE_ENV]);
  if (told === null) return fixed(deps);
  const asked = await attemptAsync(() => onConnection(deps, (client) => client.share({ ...told, running, ...(jobs === undefined ? {} : { jobs }) })));
  if (asked.ok && asked.value.ok) return say(deps, asked.value.jobs, asked.value.reason);
  const why = asked.ok ? `board refused: ${asked.value.reason}` : "board not answering";
  return say(deps, told.startedJobs, `${why}: the ${told.startedJobs} you started with`);
}

/** Whether `env` is that of a command inside a `budget run`. PURE. */
export const isUnderRun = (env: NodeJS.ProcessEnv): boolean => env[RUN_ENV] !== undefined || env[JOBS_ENV] !== undefined;

/** A run whose lease is fixed keeps the jobs it was given, which `deps` has in its environment. */
const fixed = (deps: CommandDeps): number => say(deps, Number(deps.env[JOBS_ENV]) || 1, `this lease is fixed (budget run without --elastic): the ${JOBS_ENV} you started with`);

/** Say `jobs` on the stdout of `deps` and `why` on its stderr. */
function say(deps: CommandDeps, jobs: number, why: string): number {
  deps.err(`budget: ${why}`);
  deps.out(String(jobs));
  return 0;
}

/** What `text`, the value of {@link SHARE_ENV}, tells; null when it is none. PURE. */
function toldOf(text: string | undefined): ShareTold | null {
  if (text === undefined) return null;
  const read = attempt(() => JSON.parse(text) as unknown);
  return read.ok && isRecord(read.value) && Number.isInteger(read.value.startedJobs) ? (read.value as ShareTold) : null;
}
