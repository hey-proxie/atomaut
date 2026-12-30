// @ts-check
/**
 * The merge queue's removals for jobs GitHub could not start (HEY-545): which removal is one, what is said of it, and what stops the pull request being put back. PURE: it reads no file, network or clock.
 */
import { timeOf } from "../../lib/values/time-of.ts";
import type { PullFeedback, PullQueue, QueueFailure, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { isApprovedAtHead } from "../pr-state-machine/merge-queue-removals/head-records.ts";
import { isByQueue, isFailedChecks } from "../pr-state-machine/merge-queue-removals/removal-reading.ts";
import { withoutRollUp } from "../pull-routes/without-roll-up.ts";
import type { QueueReturn, UnstartedCause, UnstartedReturn } from "./queue-returns.types.ts";

/** What is said of a head already put back once, when it is taken out again. */
const ALREADY = "already put back once at this head";

const ARMING: ReadonlySet<string> = new Set(["AutoMergeEnabledEvent", "AutoSquashEnabledEvent", "AutoRebaseEnabledEvent"]);
const DISARMING = "AutoMergeDisabledEvent";

/** The newest of the queue's `removals` when it is the queue's own for failed checks, else null: the only removal this rule answers. */
export function ownEjection({ removals }: PullQueue): QueueRemoval | null {
  const newest = removals.at(-1);
  return newest !== undefined && isFailedChecks(newest) && isByQueue(newest) ? newest : null;
}

/** The cause of `failure` when every job that failed, the roll-up job aside, is one GitHub could not start, else null: a run that could not be read, one with no failed job, and one where a step of ours failed are not. */
export function unstartedCauseOf(failure: QueueFailure): UnstartedCause | null {
  const jobs = withoutRollUp(failure.jobs, ({ name }) => name);
  const unstarted = jobs.flatMap((job) => (job.unstarted === undefined ? [] : [job.unstarted]));
  if (jobs.length === 0 || unstarted.length < jobs.length) return null;
  return { jobs: jobs.map(({ name }) => name), cause: unstarted[0].cause, runUrl: failure.runUrl };
}

/** Whether `entry` is kept of a removal for jobs GitHub could not start. */
export const isForUnstartedJobs = (entry: QueueReturn | undefined): entry is UnstartedReturn => entry?.unstarted !== undefined;

/** What `check_in` says of a kept entry, or null when it is no removal for `unstarted` jobs: the sentence, and by `returned`, `at` and `why` whether the board put the pull request back. */
export function toldOfReturn({ unstarted, returned, at, why }: QueueReturn): string | null {
  if (unstarted === undefined) return null;
  const words = unstartedWords(unstarted);
  if (returned !== undefined) return returned.after === at ? `${words}; put back once at this head at ${timeOf(returned.at).slice(11, 16)}Z` : againWords(words);
  return why === undefined ? words : `${words}; not put back: ${why}`;
}

/** The sentence every path says of a removal for jobs GitHub could not start: the `jobs`, the `cause` and the run's address (`runUrl`). */
export function unstartedWords({ jobs, cause, runUrl }: UnstartedCause): string {
  return `GitHub could not start ${jobs.join(", ")}${cause === null ? "" : `: ${cause}`} (${runUrl})`;
}

/** The sentence `words` for a head that was already put back once. */
export const againWords = (words: string): string => `${words}; ${ALREADY}, so it is left to you`;

/** Whether auto-merge was on when the pull request last entered the queue, by its timeline `events`, oldest first: it was turned on before, and not turned off in between. */
export function wasArmedAtEntry(events: readonly HoldEvent[]): boolean {
  const entered = events.findLastIndex((event) => event.__typename === "AddedToMergeQueueEvent");
  if (entered === -1) return false;
  const last = events.slice(0, entered).findLast((event) => ARMING.has(event.__typename) || event.__typename === DISARMING);
  return last !== undefined && last.__typename !== DISARMING;
}

/** Why the board's standing rules refuse to have the pull request read as `read` queued, or null when they do not; the arm bot is asked through `codeHost`. */
export function returnBlockedBy(read: PullFeedback, codeHost: Pick<CodeHost, "requestStackMerge">): string | null {
  if (codeHost.requestStackMerge === undefined) return "the code host cannot ask the arm bot";
  if (read.fromFork === true) return "it comes from a fork";
  if (!isApprovedAtHead(read)) return "it is not approved at this head";
  if (read.failing.length > 0) return "its own checks are red";
  return read.conflicting ? "it conflicts with its base" : null;
}
