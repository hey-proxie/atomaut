/** What a feedback watch records of a finished run's pull requests: the files they change, their heads, and the records a pass keeps for a run that moved on. */
// @ts-check

import { readOrNull } from "../../../lib/unreadable.ts";
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import { markedHeads } from "../../board-view/pull-requests/not-merging.ts";
import { stampedBlocks } from "../../board-view/pull-reviews/stale-block.ts";
import type { PullHead } from "../../board-view/view-types-and-filters.ts";
import { isPersonHeld } from "../../merge-holds/person.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, update } from "../../pool/pool-state.ts";
import type { QueueAnswer } from "../../pool-merge-queue/pool-merge-queue.types.ts";
import { headCommitsOf, pullFilesOf, pullHeadsOf } from "../../pool-settle/pool-settle.ts";
import { keepQueueHeads, recordQueueHeads } from "../../queue/merge/queue-merge-queue.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { keepCheckHeads, recordCheckHeads, recordPullFiles } from "../../queue/queue-transitions.ts";
import { moveOutcomeHeads, recordOutcomeHeads, recordPullHeads } from "../../queue/review/queue-pull-heads.ts";
import type { UrlRead } from "../index.types.ts";
import { mergeFlowOf } from "../merge-flow.ts";
import { finishedNow } from "../run-state.ts";
import type { FollowUpdateInput, HasUrl, HeadRead, KeepPassInput, RecordWithoutRoundInput } from "./feedback-records.types.ts";

/**
 * Record what a watch read of a finished run's pull requests: the files they change, said where the list is cut short, and the heads (`recordHeads`). Returns the run as the queue holds it once the merge flows are read from the code host, or
 * undefined when it is no longer finished (a person's Respond, Retry or Remove landed meanwhile), as after the other reads of the watch.
 * The files are written only when one changed, so a watch that finds the same files does not rewrite the queue.
 * @param context the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
export async function recordRead(context: PoolContext, entry: Entry, readable: readonly UrlRead[]): Promise<Entry | undefined> {
  const open = readable.filter(({ read }) => read.state === "open");
  sayPartialFiles(entry, open);
  const files = pullFilesOf(open);
  if (JSON.stringify(files) !== JSON.stringify(entry.pullFiles ?? {})) update(context, (queue) => recordPullFiles(queue, entry.ticket.key, files));
  await recordHeads(context, entry, readable);
  return finishedNow(context, entry);
}

/** Says which of the open pull requests change more files than were read.
 * @param entry the finished run
 * @param open the open pull requests, as read
 */
function sayPartialFiles(entry: Entry, open: readonly UrlRead[]): void {
  const partial = open.filter(({ read }) => !read.filesComplete).map(({ url }) => url);
  if (partial.length > 0) log(`${entry.ticket.key}: ${partial.join(", ")} changes more than the 100 files read, so the files past those read are unknown and hold nothing`);
}

/**
 * Record the reruns and the names the pass over a run's red checks made when it queued no round (`CheckAnswer.withoutRound`), and the removals from the merge queue it named or held ({@link QueueAnswer.withoutRound}). A finished run is
 * written only when they changed: a pass that routes a stand-off records first, since that round queues the run (HEY-132). A run that moved on while the pass was waiting keeps them through {@link keepPassRecord} (HEY-194, HEY-252).
 * @param context the pool
 * @param entry the finished run
 * @param answers the answers of the pass on the red checks and on the merge queue
 * @param answers.checks the answer on the red checks of the pass
 * @param answers.removals the answer on the merge queue of the pass
 */
export function recordWithoutRound(context: PoolContext, entry: Entry, { checks, removals }: RecordWithoutRoundInput): void {
  if (finishedNow(context, entry) === undefined) {
    keepPassRecord(context, entry, { checks, removals });
    return;
  }
  if (JSON.stringify(checks.withoutRound) !== JSON.stringify(entry.checkHeads ?? {})) update(context, (queue) => recordCheckHeads(queue, entry.ticket.key, checks.withoutRound));
  recordQueueAnswer(context, entry, removals.withoutRound);
}

/**
 * Record what the board did about a run's merge queue removals (`heads`, {@link QueueAnswer.heads}) before the round that answers them is queued. Written only when it changed, and only while the run is finished: a pass that finds the run
 * handed a round keeps what it made through {@link keepPassRecord} instead (HEY-194).
 * @param context the pool
 * @param entry the finished run
 * @param heads the heads the removals were answered at
 */
export function recordQueueAnswer(context: PoolContext, entry: Entry, heads: QueueAnswer["heads"]): void {
  if (JSON.stringify(heads) !== JSON.stringify(entry.queueHeads ?? {})) update(context, (queue) => recordQueueHeads(queue, entry.ticket.key, heads));
}

/** The records of `after` that differ from the `before` the pass compared with, and that `held` (the record the queue holds now) has not moved on from since: a record the run's round set for the same URL stays. PURE. */
const madeThisPass = <T>(before: Readonly<Record<string, T>> | undefined, after: Readonly<Record<string, T>>, held: Readonly<Record<string, T>> | undefined): Record<string, T> => {
  const isSame = (one: T | undefined, other: T | undefined): boolean => JSON.stringify(one) === JSON.stringify(other);
  return Object.fromEntries(Object.entries(after).filter(([url, record]) => !isSame(record, before?.[url]) && isSame(held?.[url], before?.[url])));
};

/**
 * Keep what a pass already did on the code host for a run that is no longer finished (HEY-194): the reruns and the names of `checks`, and, when `removals` is given, the arm bot asks, holds and named removals of the merge queue, written into
 * the run as it is now, so the round it was handed carries them and the next watch does not make them again at the same head. Only what the pass made without a round (`CheckAnswer.withoutRound`, {@link QueueAnswer.withoutRound}) is
 * kept: a head the pass would have answered with a round stays unanswered, and a URL the run's round has recorded since keeps that record. `context` is the pool, `entry` the run as the pass read it, whose records are what the pass compared with, and `answers` what the pass answered.
 */
export function keepPassRecord(context: PoolContext, entry: Entry, { checks, removals }: KeepPassInput): void {
  const key = entry.ticket.key;
  const now = context.store.get().entries.find((each) => each.ticket.key === key);
  const madeChecks = madeThisPass(entry.checkHeads, checks.withoutRound, now?.checkHeads);
  if (Object.keys(madeChecks).length > 0) update(context, (queue) => keepCheckHeads(queue, key, madeChecks));
  if (removals === undefined) return;
  const madeQueue = madeThisPass(entry.queueHeads, removals.withoutRound, now?.queueHeads);
  if (Object.keys(madeQueue).length > 0) update(context, (queue) => keepQueueHeads(queue, key, madeQueue));
}

/** The `pulls` no person holds by the record of `context`. A held one is not merging on purpose, so it is given no mark of being stuck, and no base is merged into it: that would be a new commit, whose review would lift the hold (HEY-305). */
export const unheld = <Pull extends HasUrl>(context: PoolContext, pulls: readonly Pull[]): readonly Pull[] => pulls.filter(({ url }) => !isPersonHeld(context.settings.stateDir, url));

/**
 * Record the head each pull request the watch read is at, and whether it is approved there (`pullHeads`, A11-153) with what the read said of its readiness to merge (A11-179): written only when it
 * changes, as the files are. A pull request that merged or closed since the board last asked the tracker keeps its record, so the run does not read "not read yet" for the minutes before the tracker says so.
 * A pull request the run has no outcome head for takes this head as its outcome head: the end of the run could not read it, or the run was stored before heads were recorded, and the first watch is the nearest
 * read to the end.
 * @param context the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
async function recordHeads(context: PoolContext, entry: Entry, readable: readonly UrlRead[]): Promise<void> {
  const key = entry.ticket.key;
  followUpdatesFromMain(context, entry, readable);
  const reads = Object.fromEntries(unheld(context, readable).map(({ url, read }) => [url, read]));
  const marked = await markedHeads(rememberedHeadsOf(context, readable), reads, { before: entry.pullHeads, now: context.now(), flowOf: async (repository) => readOrNull(await mergeFlowOf(context, repository)) ?? null });
  const heads = stampedBlocks(withMergeableForBlocked(marked, entry), entry.pullHeads, context.now());
  if (JSON.stringify(heads) !== JSON.stringify(entry.pullHeads ?? {})) update(context, (queue) => recordPullHeads(queue, key, { heads, now: context.now() }));
  const open = readable.filter(({ read }) => read.state === "open");
  const unrecorded = Object.fromEntries(Object.entries(headCommitsOf(open)).filter(([url]) => entry.outcomeHeads?.[url] === undefined));
  if (Object.keys(unrecorded).length > 0) update(context, (queue) => recordOutcomeHeads(queue, key, unrecorded));
}

/** {@link pullHeadsOf} of `readable`, with what the reviewers of the pool `context` remember of each head: a carried approval, and a verdict refused over an earlier commit's block (HEY-250). */
function rememberedHeadsOf(context: PoolContext, readable: readonly UrlRead[]): ReturnType<typeof pullHeadsOf> {
  const { carried, looks } = context.reviewerMemory;
  return pullHeadsOf(readable, (url, head) => carried.has(`${url}@${head}`), (url, head) => looks.get(`${url}@${head}`)?.refusedOver !== undefined);
}

/**
 * The heads as the watch records them (A11-258): `mergeable` is kept only for a run that ended `needs-human` on a requested change (`outcomeBlocks`), the one run that reads it. GitHub recomputes it for every open pull request
 * whenever its base moves, so recording it for the rest would rewrite the queue for a field nothing reads. PURE.
 * @param heads the heads as the watch records them
 * @param entry the finished run
 */
function withMergeableForBlocked(heads: Readonly<Record<string, PullHead>>, entry: Entry): Readonly<Record<string, PullHead>> {
  if (entry.outcomeBlocks !== undefined) return heads;
  return Object.fromEntries(Object.entries(heads).map(([url, { mergeable: _unread, ...rest }]) => [url, rest]));
}

/** Whether an open pull request is read at a head other than `head`. PURE.
 * @param head the head it is compared with
 * @param read what the watch read of the pull request
 */
const didMoveFrom = (head: string, read: PullFeedback): read is HeadRead => read.state === "open" && read.head !== null && read.head !== head;

/**
 * The board brought a pull request up to date with main (A11-215, the `updated` check record; A11-286, its merge of the base into a conflicting or behind one), and the watch now reads it at the head that push made: the run's outcome head moves with it, as it does for atomaut's own merge of a blocker's
 * branch (A11-153), because that push is no person's answer to a run that ended `needs-human`. An outcome head at another commit was moved by someone else, and stays.
 * @param context the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
function followUpdatesFromMain(context: PoolContext, entry: Entry, readable: readonly UrlRead[]): void {
  for (const { url, read } of readable) {
    followUpdate(context, { entry, url, read });
  }
}

function followUpdate(context: PoolContext, { entry, url, read }: FollowUpdateInput): void {
  const from = headUpdatedFromMain(context, entry, url);
  if (from === undefined || !didMoveFrom(from, read) || entry.outcomeHeads?.[url] !== from) return;
  const { head: to } = read;
  update(context, (queue) => moveOutcomeHeads(queue, entry.ticket.key, { from, to }));
}

/** The head the board merged the base into a pull request from: the one the `updated` check record names (A11-215), or the one the board's merge of the base recorded (`merging` or `behind`, A11-286, kept in memory). Undefined when it did neither. Either record may be the earlier one, so the head the run's outcome still holds is the one the next push moves it from.
 * @param context the pool
 * @param entry the finished run
 * @param url the pull request's URL
 */
function headUpdatedFromMain(context: PoolContext, entry: Entry, url: string): string | undefined {
  const updated = entry.checkHeads?.[url];
  const merged = context.baseMerges.get(url);
  const heads = [updated?.step === "updated" ? updated.head : undefined, merged?.step === "merging" || merged?.step === "behind" ? merged.head : undefined];
  return heads.find((head) => head !== undefined && head === entry.outcomeHeads?.[url]) ?? heads.find((head) => head !== undefined);
}
