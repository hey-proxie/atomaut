// @ts-check
/**
 * The reads and the ask behind a followed pull request's merge queue removals (HEY-361): the failed jobs of the removal's run, a person's hold, and the arm bot, each made with what a ticket's run uses. `queue-removal.ts` decides.
 *
 * ONE ASK PER HEAD AND REMOVAL. The time of the ask is kept BEFORE it is made and taken back only when it is refused: a crash between the two can lose a requeue, and never makes a second.
 */
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { personHoldWords } from "../../holds/person-hold.ts";
import { failedTestOf } from "../pr-state-machine/failure-words.ts";
import { readPersonHold } from "../merge-holds/person-read.ts";
import { handHoldWords, reviewNoteOf } from "../merge-holds/person.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { armBotRefusal, readFailed } from "../pool-merge-queue/pool-merge-queue.ts";
import { log } from "../pool/pool-state.ts";
import type { ReadJob } from "../pr-state-machine/pr-state-machine.ts";
import type { FollowedRead } from "./problem.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { ejectionOf, ejections, notedRemoval, type QueueLook, type QueueWatch, requeueOwed, toldOf, watchAt } from "./queue-removal.ts";
import { isFollowedPull, keepQueue } from "./store.ts";

/** One followed pull request's look on the board, and how long (`retryMs`) a failed read of a run, or a refused ask, waits. */
type Watch = Readonly<{ ctx: PoolContext; url: string; look: QueueLook; retryMs: number }>;

/**
 * Answer the merge queue's removals of the followed pull request at `url`, and give what to keep of them. A host that reads no timeline changes nothing.
 * @param ctx the board
 * @param url the pull request's address
 * @param found the look's reads, the record the last look kept, and how long a failed read or ask waits
 * @param found.read the look's reads
 * @param found.kept the record the last look kept, if any
 * @param found.retryMs how long a failed read of the run, or a refused ask, waits
 */
export async function watchQueue(ctx: PoolContext, url: string, { read, kept, retryMs }: Readonly<{ read: FollowedRead; kept: QueueWatch | undefined; retryMs: number }>): Promise<QueueWatch | undefined> {
  const { queue } = read.feedback;
  if (queue === undefined) return kept === undefined ? undefined : watchAt(kept, read.state.head);
  const watch: Watch = { ctx, url, retryMs, look: { read, canAsk: ctx.codeHost.requestStackMerge !== undefined, now: ctx.now() } };
  return withTold(await answered(watch, notedRemoval(watchAt(kept, read.state.head), read.feedback)), watch.look);
}

/** The record after the reads and the ask that `watch` owes, from the `record` at this head. */
async function answered(watch: Watch, record: QueueWatch): Promise<QueueWatch> {
  const ejection = ejectionOf(watch.look.read.feedback.queue!);
  const known = ejection === null ? record : await withFailure(watch, record, ejection);
  const owed = requeueOwed(known, watch.look);
  return owed === null ? known : requeue(watch, known, owed.after);
}

/** `record` with what the item says of it after the `look`, if anything. */
function withTold(record: QueueWatch, look: QueueLook): QueueWatch {
  const told = toldOf(record, look);
  const rest = withoutKeys(record, "told");
  return told === null ? rest : { ...rest, told };
}

/** `record` with the failed jobs of `removal`, read once on this `watch`, and again after the retry time while they cannot be read. */
async function withFailure(watch: Watch, record: QueueWatch, removal: QueueRemoval): Promise<QueueWatch> {
  const { ctx, url, look, retryMs } = watch;
  if (hasFailure(record, removal, look.now)) return record;
  const { failure, jobs } = await readFailed(ctx, url, { removal, count: ejections(look.read.feedback.queue!), prior: undefined });
  const rest = withoutKeys(record, "readRetryAt");
  if (failure === null) return { ...rest, removedAt: removal.at, failed: null, readRetryAt: look.now + retryMs };
  return { ...rest, removedAt: removal.at, failed: jobs.length === 0 ? "its run names no failed job" : jobs.map(failedWords).join("; ") };
}

/** Whether the record holds the failed jobs of `removal`: read (`removedAt`, `failed`), or unreadable with its `readRetryAt` still after the clock's `now`. */
function hasFailure({ removedAt, failed, readRetryAt = 0 }: QueueWatch, removal: QueueRemoval, now: number): boolean {
  if (removedAt !== removal.at) return false;
  return failed !== null || now < readRetryAt;
}

/** A failed `job` by name, with the first failing test its log, read as `check`, names. */
function failedWords({ job, check }: ReadJob): string {
  if (!check.readable) return `\`${job.name}\` failed, and its log could not be read`;
  const test = failedTestOf(check);
  return test === job.name ? `\`${job.name}\` failed` : `\`${job.name}\` failed, first failing test: \`${test}\``;
}

/** Ask for the pull request of `watch` to be queued, after the removal at `after` (null for a new head), unless a person holds it or the following ended meanwhile; give the `record` of it. */
async function requeue(watch: Watch, record: QueueWatch, after: number | null): Promise<QueueWatch> {
  const stopped = await holdRefusal(watch);
  if (stopped !== null) return { ...record, stopped };
  return isFollowedPull(watch.ctx.settings.stateDir, watch.url) ? askArmBot(watch, record, after) : record;
}

/** Ask the arm bot, with the ask kept in the `record` before it is made, and answer the removal at `after` with what came of it on this `watch`. */
async function askArmBot(watch: Watch, record: QueueWatch, after: number | null): Promise<QueueWatch> {
  const { ctx, url, look } = watch;
  const rest = withoutKeys(record, "refused");
  const asking: QueueWatch = { ...rest, asked: { at: look.now, after } };
  keepQueue(ctx.settings.stateDir, url, asking);
  const why = await armBotRefusal(ctx, url);
  if (why !== null) return refusedAsk(watch, record, why);
  say(url, record.head, `it was thrown out of the merge queue${after === null ? " at an earlier head" : ""}, and the arm bot was asked to queue it`);
  return asking;
}

/** The `record` of an ask the arm bot refused for `why`: the ask taken back, to be made again `retryMs` after the `look`'s time, kept for the pull request at `url` on `ctx`, and said when the reason changed. */
function refusedAsk({ ctx, url, look, retryMs }: Watch, record: QueueWatch, why: string): QueueWatch {
  const words = `the arm bot could not be asked (${why})`;
  if (record.refused?.words !== words) say(url, record.head, `${words}, asked again later`);
  const refused: QueueWatch = { ...record, refused: { words, retryAt: look.now + retryMs } };
  keepQueue(ctx.settings.stateDir, url, refused);
  return refused;
}

/** Say `what` came of `head` of the followed pull request at `url` in the board's log. */
function say(url: string, head: string, what: string): void {
  log(`followed: ${pullLabel(url)} at ${head.slice(0, 8)}: ${what}`);
}

/** Why a review's or a person's hold on the pull request at `url`, or one that cannot be read through `ctx`, stops the ask, or null. A person's is read fresh, just before the ask. */
async function holdRefusal({ ctx, url }: Watch): Promise<string | null> {
  const recorded = handHoldWords(ctx.settings.stateDir, url) ?? reviewNoteOf(ctx.settings.stateDir, url);
  if (recorded !== null) return recorded;
  ctx.codeHost.refreshPull?.(url);
  const read = await readPersonHold(ctx, url);
  if (read === "unread") return "whether a person holds it could not be read";
  if (read === "untold" || read.hold === null) return null;
  return personHoldWords(read.hold);
}
