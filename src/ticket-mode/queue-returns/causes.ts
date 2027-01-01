// @ts-check
/**
 * The removals from the merge queue that the change cannot have caused (HEY-679): the queue's time running out, and a failure the default branch had too. PURE: it reads no file, network or clock.
 */
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { MainRead } from "../pool-checks/pool-foreign-checks.types.ts";
import { MAX_REARMS } from "../pr-state-machine/merge-queue-types.ts";
import { withoutRollUp } from "../pull-routes/without-roll-up.ts";
import type { MainReds } from "./main-reds.types.ts";
import type { FailedJobs, MainVerdict, QueueReturn, Seen, Stretch } from "./queue-returns.types.ts";
import { unstartedWords } from "./unstarted.ts";

/** What is said of a removal because the queue's time ran out. */
export const TIMED_OUT_WORDS = "the merge queue's time for its checks ran out";

/** The names of the `jobs` that failed in a run, the roll-up job aside, with its `runId` and address (`runUrl`); undefined when it names none. */
export function failedJobsOf({ jobs, runId, runUrl }: QueueFailure): FailedJobs | undefined {
  const names = withoutRollUp(jobs, ({ name }) => name).map(({ name }) => name);
  return names.length === 0 ? undefined : { names, runId, runUrl };
}

/**
 * What the default branch says of the failed `jobs`, by its checks now (`main`) and the stretches they were seen red (`reds`) while the head was queued (`queued`):
 * `mended` when each was red there and passes now, `waiting` on those that do not pass yet, `unsure` while main cannot say, else `own`. A host that names no passing check can never say one was mended, so the failure is the change's own.
 */
export function mainVerdict(jobs: readonly string[], { main, reds, queued }: Seen): MainVerdict {
  const { failing, passing, pending, branch } = main;
  if (passing === null) return { kind: "own" };
  const unshown = jobs.filter((job) => !failing.has(job) && !wasRed(reds[job], queued));
  if (unshown.length === 0) return mendVerdict(jobs, main);
  const isUnsaid = branch === null || unshown.some((job) => pending?.has(job) === true);
  return { kind: isUnsaid ? "unsure" : "own" };
}

/** Whether a check with these `spans` was seen red at some time between `from` and `to`. */
const wasRed = (spans: MainReds[string] | undefined, { from, to }: Stretch): boolean => spans?.some(({ first, last }) => first <= to && last >= from) === true;

/** Whether the failed `jobs` of a failure the default branch had too pass there now, by its checks (`passing`): a job that is red, running or unread there is still waited on. */
export function mendVerdict(jobs: readonly string[], { passing }: MainRead): MainVerdict {
  const waiting = jobs.filter((job) => passing?.has(job) !== true);
  return waiting.length === 0 ? { kind: "mended" } : { kind: "waiting", jobs: waiting };
}

/** What is said of a failure the default branch had too, in the jobs (`names`) and the run (`runUrl`). */
export const mainWords = ({ names, runUrl }: FailedJobs): string => `the merge queue's run failed in ${names.join(", ")}, which the default branch had red too (${runUrl})`;

/** The sentence for the removal an entry is of, by whether it is for `unstarted` jobs, `timedOut`, or `failed` jobs that are the default branch's (`onMain`); null when it is the change's own to answer. */
export function causeWords({ unstarted, timedOut, onMain, failed }: QueueReturn): string | null {
  if (unstarted !== undefined) return unstartedWords(unstarted);
  if (timedOut === true) return TIMED_OUT_WORDS;
  return onMain === true && failed !== undefined ? mainWords(failed) : null;
}

/** Whether the head was already put back for unstarted jobs: by `unstartedAsked`, or by a `returned` kept before put-backs were listed (`putBack`), which only that cause made. */
export const wasAskedForUnstarted = ({ unstartedAsked, returned, putBack }: QueueReturn): boolean => unstartedAsked === true || (returned !== undefined && putBack === undefined);

/** Every removal of the head it was put back after: `putBack`, or the one `returned` of a record kept before they were listed. */
export const putBackOf = ({ returned, putBack }: QueueReturn): readonly number[] => putBack ?? (returned === undefined ? [] : [returned.after]);

/** What is said, after its words, of the head of `entry` that may not be put back again: once for unstarted jobs. */
export const spentWords = (entry: QueueReturn): string =>
  `already put back ${entry.unstarted !== undefined && wasAskedForUnstarted(entry) ? "once" : `${MAX_REARMS} times`} at this head, so it is left to you`;

/**
 * Whether the head of `entry` has had its put-backs for this removal: {@link MAX_REARMS} in all, and of those one for `unstarted` jobs.
 * The removal it was already put back after is not counted here.
 */
export function isSpent(entry: QueueReturn): boolean {
  if (entry.unstarted !== undefined && wasAskedForUnstarted(entry)) return true;
  return putBackOf(entry).length >= MAX_REARMS;
}
