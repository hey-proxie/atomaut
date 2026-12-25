/** What a feedback watch records of a finished run's pull requests: the files they change, their heads, and the records a pass keeps for a run that moved on. */
// @ts-check

import { log, update } from "../pool/pool-state.ts";
import { headCommitsOf, pullFilesOf, pullHeadsOf } from "../pool-settle/pool-settle.ts";
import { keepCheckHeads, recordCheckHeads, recordPullFiles } from "../queue/queue-transitions.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { moveOutcomeHeads, recordOutcomeHeads, recordPullHeads } from "../queue/queue-pull-heads.ts";
import { stampedBlocks } from "../board-view/stale-block.ts";
import { type PullHead } from "../board-view/view-types-and-filters.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { CheckAnswer } from "../pool-checks/pool-checks.types.ts";
import type { QueueAnswer } from "../pool-merge-queue/pool-merge-queue.types.ts";
import { keepQueueHeads, recordQueueHeads } from "../queue/queue-merge-queue.ts";
import { isPersonHeld } from "../merge-holds/person.ts";
import { markedHeads } from "../board-view/not-merging.ts";
import { finishedNow } from "./run-state.ts";
import { mergeFlowOf } from "./merge-flow.ts";

/**
 * Record what a watch read of a finished run's pull requests: the files they change, said where the list is cut short, and the heads (`recordHeads`). Returns the run as the queue holds it once the merge flows are read from the code host, or
 * undefined when it is no longer finished (a person's Respond, Retry or Remove landed meanwhile), as after the other reads of the watch.
 * The files are written only when one changed, so a watch that finds the same files does not rewrite the queue.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
export async function recordRead(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  const open = readable.filter(({ read }) => read.state === "open");
  sayPartialFiles(entry, open);
  const files = pullFilesOf(open);
  if (JSON.stringify(files) !== JSON.stringify(entry.pullFiles ?? {})) update(ctx, (queue) => recordPullFiles(queue, entry.ticket.key, files));
  await recordHeads(ctx, entry, readable);
  return finishedNow(ctx, entry);
}

/** Says which of the open pull requests change more files than were read.
 * @param entry the finished run
 * @param open the open pull requests, as read
 */
function sayPartialFiles(entry: Entry, open: readonly { url: string; read: PullFeedback }[]): void {
  const partial = open.filter(({ read }) => !read.filesComplete).map(({ url }) => url);
  if (partial.length > 0) log(`${entry.ticket.key}: ${partial.join(", ")} changes more than the 100 files read, so the files past those read are unknown and hold nothing`);
}

/**
 * Record the reruns and the names the pass over a run's red checks made when it queued no round ({@link CheckAnswer.withoutRound}), and the removals from the merge queue it named or held ({@link QueueAnswer.withoutRound}). A finished run is
 * written only when they changed: a pass that routes a stand-off records first, since that round queues the run (HEY-132). A run that moved on while the pass was waiting keeps them through {@link keepPassRecord} (HEY-194, HEY-252).
 * @param ctx the pool
 * @param entry the finished run
 * @param answers the answers of the pass on the red checks and on the merge queue
 * @param answers.checks the answer on the red checks of the pass
 * @param answers.removals the answer on the merge queue of the pass
 */
export function recordWithoutRound(ctx: PoolContext, entry: Entry, { checks, removals }: { checks: CheckAnswer; removals: QueueAnswer }): void {
  if (finishedNow(ctx, entry) === undefined) {
    keepPassRecord(ctx, entry, { checks, removals });
    return;
  }
  if (JSON.stringify(checks.withoutRound) !== JSON.stringify(entry.checkHeads ?? {})) update(ctx, (queue) => recordCheckHeads(queue, entry.ticket.key, checks.withoutRound));
  recordQueueAnswer(ctx, entry, removals.withoutRound);
}

/**
 * Record what the board did about a run's merge queue removals (`heads`, {@link QueueAnswer.heads}) before the round that answers them is queued. Written only when it changed, and only while the run is finished: a pass that finds the run
 * handed a round keeps what it made through {@link keepPassRecord} instead (HEY-194).
 * @param ctx the pool
 * @param entry the finished run
 * @param heads the heads the removals were answered at
 */
export function recordQueueAnswer(ctx: PoolContext, entry: Entry, heads: QueueAnswer["heads"]): void {
  if (JSON.stringify(heads) !== JSON.stringify(entry.queueHeads ?? {})) update(ctx, (queue) => recordQueueHeads(queue, entry.ticket.key, heads));
}

/** The records of `after` that differ from the `before` the pass compared with, and that `held` (the record the queue holds now) has not moved on from since: a record the run's round set for the same URL stays. PURE. */
const madeThisPass = <T>(before: Readonly<Record<string, T>> | undefined, after: Readonly<Record<string, T>>, held: Readonly<Record<string, T>> | undefined): Record<string, T> => {
  const same = (one: T | undefined, other: T | undefined): boolean => JSON.stringify(one) === JSON.stringify(other);
  return Object.fromEntries(Object.entries(after).filter(([url, record]) => !same(record, before?.[url]) && same(held?.[url], before?.[url])));
};

/**
 * Keep what a pass already did on the code host for a run that is no longer finished (HEY-194): the reruns and the names of `checks`, and, when `removals` is given, the arm bot asks, holds and named removals of the merge queue, written into
 * the run as it is now, so the round it was handed carries them and the next watch does not make them again at the same head. Only what the pass made without a round ({@link CheckAnswer.withoutRound}, {@link QueueAnswer.withoutRound}) is
 * kept: a head the pass would have answered with a round stays unanswered, and a URL the run's round has recorded since keeps that record. `ctx` is the pool, `entry` the run as the pass read it, whose records are what the pass compared with, and `answers` what the pass answered.
 */
export function keepPassRecord(ctx: PoolContext, entry: Entry, { checks, removals }: { checks: CheckAnswer; removals?: QueueAnswer }): void {
  const key = entry.ticket.key;
  const now = ctx.store.get().entries.find((each) => each.ticket.key === key);
  const madeChecks = madeThisPass(entry.checkHeads, checks.withoutRound, now?.checkHeads);
  if (Object.keys(madeChecks).length > 0) update(ctx, (queue) => keepCheckHeads(queue, key, madeChecks));
  if (removals === undefined) return;
  const madeQueue = madeThisPass(entry.queueHeads, removals.withoutRound, now?.queueHeads);
  if (Object.keys(madeQueue).length > 0) update(ctx, (queue) => keepQueueHeads(queue, key, madeQueue));
}

/** The `pulls` no person holds by the record of `ctx`. A held one is not merging on purpose, so it is given no mark of being stuck, and no base is merged into it: that would be a new commit, whose review would lift the hold (HEY-305). */
export const unheld = <Pull extends { url: string }>(ctx: PoolContext, pulls: readonly Pull[]): readonly Pull[] => pulls.filter(({ url }) => !isPersonHeld(ctx.settings.stateDir, url));

/**
 * Record the head each pull request the watch read is at, and whether it is approved there (`pullHeads`, A11-153) with what the read said of its readiness to merge (A11-179): written only when it
 * changes, as the files are. A pull request that merged or closed since the board last asked the tracker keeps its record, so the run does not read "not read yet" for the minutes before the tracker says so.
 * A pull request the run has no outcome head for takes this head as its outcome head: the end of the run could not read it, or the run was stored before heads were recorded, and the first watch is the nearest
 * read to the end.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
async function recordHeads(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): Promise<void> {
  const key = entry.ticket.key;
  followUpdatesFromMain(ctx, entry, readable);
  const reads = Object.fromEntries(unheld(ctx, readable).map(({ url, read }) => [url, read]));
  const marked = await markedHeads(rememberedHeadsOf(ctx, readable), reads, { before: entry.pullHeads, now: ctx.now(), flowOf: (repository) => mergeFlowOf(ctx, repository) });
  const heads = stampedBlocks(withMergeableForBlocked(marked, entry), entry.pullHeads, ctx.now());
  if (JSON.stringify(heads) !== JSON.stringify(entry.pullHeads ?? {})) update(ctx, (queue) => recordPullHeads(queue, key, { heads, now: ctx.now() }));
  const open = readable.filter(({ read }) => read.state === "open");
  const unrecorded = Object.fromEntries(Object.entries(headCommitsOf(open)).filter(([url]) => entry.outcomeHeads?.[url] === undefined));
  if (Object.keys(unrecorded).length > 0) update(ctx, (queue) => recordOutcomeHeads(queue, key, unrecorded));
}

/** {@link pullHeadsOf} of `readable`, with what the reviewers of the pool `ctx` remember of each head: a carried approval, and a verdict refused over an earlier commit's block (HEY-250). */
function rememberedHeadsOf(ctx: PoolContext, readable: readonly { url: string; read: PullFeedback }[]): ReturnType<typeof pullHeadsOf> {
  const { carried, looks } = ctx.reviewerMemory;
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
const movedFrom = (head: string, read: PullFeedback): boolean => read.state === "open" && read.head !== null && read.head !== head;

/**
 * The board brought a pull request up to date with main (A11-215, the `updated` check record; A11-286, its merge of the base into a conflicting or behind one), and the watch now reads it at the head that push made: the run's outcome head moves with it, as it does for atomaut's own merge of a blocker's
 * branch (A11-153), because that push is no person's answer to a run that ended `needs-human`. An outcome head at another commit was moved by someone else, and stays.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
function followUpdatesFromMain(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): void {
  for (const { url, read } of readable) {
    followUpdate(ctx, { entry, url, read });
  }
}

function followUpdate(ctx: PoolContext, { entry, url, read }: { entry: Entry; url: string; read: PullFeedback }): void {
  const from = headUpdatedFromMain(ctx, entry, url);
  if (from === undefined || !movedFrom(from, read) || entry.outcomeHeads?.[url] !== from) return;
  const to = read.head!;
  update(ctx, (queue) => moveOutcomeHeads(queue, entry.ticket.key, { from, to }));
}

/** The head the board merged the base into a pull request from: the one the `updated` check record names (A11-215), or the one the board's merge of the base recorded (`merging` or `behind`, A11-286, kept in memory). Undefined when it did neither. Either record may be the earlier one, so the head the run's outcome still holds is the one the next push moves it from.
 * @param ctx the pool
 * @param entry the finished run
 * @param url the pull request's URL
 */
function headUpdatedFromMain(ctx: PoolContext, entry: Entry, url: string): string | undefined {
  const updated = entry.checkHeads?.[url];
  const merged = ctx.baseMerges.get(url);
  const heads = [updated?.step === "updated" ? updated.head : undefined, merged?.step === "merging" || merged?.step === "behind" ? merged.head : undefined];
  return heads.find((head) => head !== undefined && head === entry.outcomeHeads?.[url]) ?? heads.find((head) => head !== undefined);
}
