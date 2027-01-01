// @ts-check
/**
 * The reads and the ask behind a followed pull request's merge queue removals (HEY-361): the failed jobs of the removal's run, a person's hold, and the arm bot, each made with what a ticket's run uses. `queue-removal.ts` decides.
 *
 * ONE ASK PER HEAD AND REMOVAL. The time of the ask is kept BEFORE it is made and taken back only when it is refused: a crash between the two can lose a requeue, and never makes a second.
 */
import { isUnreadable } from "../../lib/unreadable.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { readFailed } from "../pool-merge-queue/pool-merge-queue/merge-group-reads.ts";
import { failedTestOf } from "../pr-state-machine/failure-words.ts";
import { isFailedChecks } from "../pr-state-machine/merge-queue-removals/removal-reading.ts";
import type { ReadJob } from "../pr-state-machine/merge-queue-types.types.ts";
import { armBotRefusal, holdRefusal, readRemovalFailure } from "../queue-returns/asks.ts";
import type { ReturnAsk, ReturnOutcome } from "../queue-returns/queue-returns.types.ts";
import { judgeRemoval, returnToQueue } from "../queue-returns/returns.ts";
import { sparedOf } from "../queue-returns/spared.ts";
import { ownEjection } from "../queue-returns/unstarted.ts";
import type { FollowedRead } from "./problem.types.ts";
import { ejections, notedRemoval, requeueOwed, toldOf, watchAt } from "./queue-removal.ts";
import type { QueuedRead, QueueLook, QueueWatch } from "./queue-removal.types.ts";
import type { RemovalRead, Watch, WatchQueueInput } from "./queue-requeue.types.ts";
import { isFollowedPull, JOBS_UNREAD, keepQueue } from "./store.ts";

/**
 * Answer the merge queue's removals of the followed pull request at `url`, and give what to keep of them. A host that reads no timeline changes nothing.
 * @param context the board
 * @param url the pull request's address
 * @param found the look's reads, the record the last look kept, and how long a failed read or ask waits
 * @param found.read the look's reads
 * @param found.kept the record the last look kept, if any
 * @param found.retryMs how long a failed read of the run, or a refused ask, waits
 */
export async function watchQueue(context: PoolContext, url: string, { read, kept, retryMs }: WatchQueueInput): Promise<QueueWatch | undefined> {
  if (!hasQueue(read)) return kept === undefined ? undefined : watchAt(kept, read.state.head);
  const watch: Watch = { context, url, retryMs, look: { read, canAsk: context.codeHost.requestStackMerge !== undefined, now: context.now() } };
  const removal = notedRemoval(watchAt(kept, read.state.head), read.feedback);
  return withTold(await answered(watch, removal), watch.look);
}

/** Whether the host said, in `read`, what the merge queue did to the pull request. */
const hasQueue = (read: FollowedRead): read is QueuedRead => read.feedback.queue !== undefined;

/** The record after the reads and the ask that `watch` owes, from the `record` at this head. */
async function answered(watch: Watch, record: QueueWatch): Promise<QueueWatch> {
  const ejection = ownEjection(watch.look.read.feedback.queue);
  if (ejection === null) return askedIfOwed(watch, record);
  const { entry, read } = await judge(watch, record.head, ejection);
  const spared = await sparedOf(watch.context, { url: watch.url, entry });
  if (spared !== null) return returned(watch, record, spared);
  if (!isFailedChecks(ejection)) return askedIfOwed(watch, record);
  return askedIfOwed(watch, await withFailure(watch, record, { removal: ejection, read }));
}

/** The `record` after the ask that `watch` owes on it, or as it is when none is owed. */
async function askedIfOwed(watch: Watch, record: QueueWatch): Promise<QueueWatch> {
  const owed = requeueOwed(record, watch.look);
  return owed === null ? record : requeue(watch, record, owed.after);
}

/** Judge the `removal` of the pull request (`url`) watched on `context` at `head`. */
const judge = ({ context, url }: Watch, head: string, removal: QueueRemoval) => judgeRemoval(context, { url, head, removal }, () => readRemovalFailure(context, url, removal));

/** On this `watch`, the `record` of a removal the change did not cause, after the pull request was put back, or not (`kept`: what is kept of it, and why it is spared). */
async function returned(watch: Watch, record: QueueWatch, kept: Pick<ReturnAsk, "entry" | "spared">): Promise<QueueWatch> {
  const { entry } = kept;
  const { context, url, look } = watch;
  const isStillOwed = () => isFollowedPull(context.settings.stateDir, url);
  const outcome = await returnToQueue({ context, url, read: look.read.feedback, ...kept, lead: "followed:", isStillOwed });
  return { ...withoutKeys(record, "refused", "readRetryAt", "removedAt"), failed: outcome.words, ...saidOf(outcome, entry.at), ...(kept.spared.wait !== undefined && { awaitsMain: true }) };
}

/** What the record keeps of the `outcome` for the removal at `after`. PURE. */
function saidOf(outcome: ReturnOutcome, after: number): Pick<QueueWatch, "spared" | "asked" | "stopped"> {
  if (outcome.kind === "again") return { spared: "again", stopped: outcome.why };
  if (outcome.kind === "asked") return { spared: "answered", asked: { at: outcome.at, after } };
  return { spared: "answered", ...(outcome.kind === "waiting" && { stopped: outcome.why }) };
}

/** `record` with what the item says of it after the `look`, if anything. */
function withTold(record: QueueWatch, look: QueueLook): QueueWatch {
  const told = toldOf(record, look);
  const rest = withoutKeys(record, "told");
  return told === null ? rest : { ...rest, told };
}

/** `record` with the failed jobs of `removal`, read once on this `watch` (`read`, when the run was read already), and again after the retry time while they cannot be read. */
async function withFailure(watch: Watch, record: QueueWatch, { removal, read }: RemovalRead): Promise<QueueWatch> {
  const { context, url, look, retryMs } = watch;
  if (hasFailure(record, removal, look.now)) return record;
  const { failure, jobs } = await readFailed(context, url, { removal, count: ejections(look.read.feedback.queue), prior: undefined, ...(read !== undefined && { read }) });
  const rest = withoutKeys(record, "readRetryAt");
  if (failure === null) return { ...rest, removedAt: removal.at, failed: { unreadable: JOBS_UNREAD }, readRetryAt: look.now + retryMs };
  return { ...rest, removedAt: removal.at, failed: jobs.length === 0 ? "its run names no failed job" : jobs.map(failedWords).join("; ") };
}

/** Whether the record holds the failed jobs of `removal`: read (`removedAt`, `failed`), or unreadable with its `readRetryAt` still after the clock's `now`. */
function hasFailure({ removedAt, failed, readRetryAt = 0 }: QueueWatch, removal: QueueRemoval, now: number): boolean {
  if (removedAt !== removal.at) return false;
  return !isUnreadable(failed) || now < readRetryAt;
}

/** A failed `job` by name, with the first failing test its log, read as `check`, names, or else the error it ended on. */
function failedWords({ job, check }: ReadJob): string {
  if (!check.readable) return `\`${job.name}\` failed, and its log could not be read`;
  const { failure } = check;
  if (failure === undefined) return `\`${job.name}\` failed`;
  if (failure.kind === "error") return `\`${job.name}\` failed, and no failed test is named; it ended on: ${failure.text}`;
  return `\`${job.name}\` failed, first failing test: \`${failedTestOf(check)}\``;
}

/** Ask for the pull request of `watch` to be queued, after the removal at `after` (null for a new head), unless a person holds it or the following ended meanwhile; give the `record` of it. */
async function requeue(watch: Watch, record: QueueWatch, after: number | null): Promise<QueueWatch> {
  const stopped = await holdRefusal(watch.context, watch.url);
  if (stopped !== null) return { ...record, stopped };
  return isFollowedPull(watch.context.settings.stateDir, watch.url) ? askArmBot(watch, record, after) : record;
}

/** Ask the arm bot, with the ask kept in the `record` before it is made, and answer the removal at `after` with what came of it on this `watch`. */
async function askArmBot(watch: Watch, record: QueueWatch, after: number | null): Promise<QueueWatch> {
  const { context, url, look } = watch;
  const rest = withoutKeys(record, "refused");
  const asking: QueueWatch = { ...rest, asked: { at: look.now, after } };
  keepQueue(context.settings.stateDir, url, asking);
  const why = await armBotRefusal(context, url);
  if (why !== null) return refusedAsk(watch, record, why);
  say(url, record.head, `it was thrown out of the merge queue${after === null ? " at an earlier head" : ""}, and the arm bot was asked to queue it`);
  return asking;
}

/** The `record` of an ask the arm bot refused for `why`: the ask taken back, to be made again `retryMs` after the `look`'s time, kept for the pull request at `url` on `context`, and said when the reason changed. */
function refusedAsk({ context, url, look, retryMs }: Watch, record: QueueWatch, why: string): QueueWatch {
  const words = `the arm bot could not be asked (${why})`;
  if (record.refused?.words !== words) say(url, record.head, `${words}, asked again later`);
  const refused: QueueWatch = { ...record, refused: { words, retryAt: look.now + retryMs } };
  keepQueue(context.settings.stateDir, url, refused);
  return refused;
}

/** Say `what` came of `head` of the followed pull request at `url` in the board's log. */
function say(url: string, head: string, what: string): void {
  log(`followed: ${pullLabel(url)} at ${head.slice(0, 8)}: ${what}`);
}
