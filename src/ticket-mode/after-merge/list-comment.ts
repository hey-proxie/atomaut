// @ts-check
/** The comment that lists a finished run's After-merge checks on its ticket (A11-173), posted once. */

import { attemptAsync } from "../../lib/attempt.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, isGone, postOnTicket } from "../missing-tickets/post.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { afterMergeDue, afterMergeUnposted, markAfterMergePosted, markAfterMergeUnposted, passOverOldAfterMerge, recordAfterMerge } from "../queue/merge/queue-after-merge.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { type ChecksFile } from "./checks.ts";
import { namedOwner, runnerPhrase } from "./checks/runners.ts";
import { recordsOfListed } from "./checks/seeding.ts";
import { seedListedChecks } from "./sweep.ts";
import type { CommentingContext } from "./sweep.types.ts";
import { canComment } from "./sweep/close-posts.ts";

/**
 * List the After-merge checks of each run of `context` that is due them ({@link afterMergeDue}: merged, or with nothing but them left, A11-173, HEY-385): the ticket's After-merge lines, with who each names, are recorded on the run, which the board's
 * "After-merge checks" list shows, and then posted once as a comment on the ticket, whoever completed it. A tracker that cannot comment has them on the board alone, and the log says so.
 * @param context the pool's context
 */
export async function noteAfterMerge(context: PoolContext): Promise<void> {
  const { store } = context;
  passOverOldRuns(context);
  for (const { entry, lines } of afterMergeDue(store.get())) {
    update(context, (queue) => recordAfterMerge(queue, entry.ticket.key, lines));
    if (!canComment(context)) log(`${entry.ticket.key}: its After-merge checks are on the board; this tracker cannot post them as a comment`);
  }
  await postAfterMergeLists(context);
}

/**
 * On the board's first pass, pass over the old runs that are due ({@link passOverOldAfterMerge}, HEY-549), and log which.
 * @param context the pool's context
 */
function passOverOldRuns(context: PoolContext): void {
  if (context.store.get().afterMergeReadFrom !== undefined) return;
  update(context, (queue) => passOverOldAfterMerge(queue, context.now()));
  const keys = context.store.get().entries.filter((entry) => entry.afterMergePassedOver === true).map((entry) => entry.ticket.key);
  if (keys.length > 0) log(`After-merge lines are now read wherever a ticket writes them; finished runs older than a day are not listed by themselves: ${keys.join(", ")}`);
}

/**
 * Post the listed After-merge checks of each run of `context` not posted yet. The lines are copied into checks first, since the comment says who runs each (HEY-25): a checks file that cannot be read, or a line whose check is still an
 * earlier run's, leaves the comment for the next refresh, so no runner is guessed. The post is marked before it is sent, so a second sweep never posts it beside the first, and unmarked when it fails, so the next sweep tries again.
 * @param context the pool's context
 */
async function postAfterMergeLists(context: PoolContext): Promise<void> {
  const { store } = context;
  if (!canComment(context) || afterMergeUnposted(store.get()).length === 0) return;
  const read = await attemptAsync(() => seedListedChecks(context));
  if (!read.ok) return log(`the After-merge comments are not posted, since who runs each line cannot be read: ${messageOf(read.error)}`);
  for (const entry of afterMergeUnposted(store.get())) await postList(context, entry, read.value);
}

/** Post through `context` the After-merge list of the run `entry`, from `checks`, unless its ticket counts as gone (HEY-272) or a line has no check yet.
 * @param context the pool's context
 */
async function postList(context: CommentingContext, entry: Entry, checks: ChecksFile): Promise<void> {
  const key = entry.ticket.key;
  if (isGone(boardGuard(context.settings.stateDir, context.now), key)) return;
  const comment = afterMergeComment(entry, checks);
  if (comment === null) return log(`${key}: its After-merge comment waits until each of its lines is a check of its own`);
  await sendList(context, key, comment);
}

/** Post `comment`, the After-merge list of `key`'s run, through `context`'s tracker: marked posted before it is sent, and unmarked when it fails or the tracker does not have the ticket (HEY-272).
 * @param context the pool's context
 */
async function sendList(context: CommentingContext, key: string, comment: string): Promise<void> {
  update(context, (queue) => markAfterMergePosted(queue, key));
  await releaseOnFailure(context, key, comment);
}

/** Send the claimed `comment` on `key` through `context`'s tracker, and unmark the run when it was not posted.
 * @param context the pool's context
 */
async function releaseOnFailure(context: CommentingContext, key: string, comment: string): Promise<void> {
  try {
    const post = () => context.source.comment(key, comment);
    if ((await postOnTicket(boardGuard(context.settings.stateDir, context.now), key, post)) === GONE) update(context, (queue) => markAfterMergeUnposted(queue, key));
  } catch (error) {
    update(context, (queue) => markAfterMergeUnposted(queue, key));
    log(errorLine(`${key}: its After-merge checks could not be posted as a comment, and are tried again at the next refresh: ${messageOf(error)}`, { code: "tracker-comment-failed", ticket: key }));
  }
}

/** The comment that lists the run `entry`'s After-merge checks on its ticket, each with who its line names or, when it names no one, who runs its check; null while a line has no check of this run's in `checks`. PURE. */
export function afterMergeComment(entry: Entry, checks: ChecksFile): string | null {
  const records = recordsOfListed(checks, entry);
  if (records === null) return null;
  const merged = pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged").map(({ url }) => pullLabel(url));
  const lines = (entry.afterMerge ?? []).map(({ line, owner }, at) => `- ${line} (${namedOwner(owner) ?? namedOwner(records[at].owner) ?? runnerPhrase(records[at].runner)})`);
  const why = merged.length === 0 ? "which has no pull request" : `now that ${merged.join(", ")} merged`;
  return [`After-merge checks for ${entry.ticket.key}, ${why}:`, ...lines].join("\n");
}
