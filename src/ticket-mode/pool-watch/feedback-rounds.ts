/** The rounds a feedback watch queues for a finished run: which lines a round answers, its conflict and cap options, and the runs it resumes unwatched. */
// @ts-check

import { log, update } from "../pool/pool-state.ts";
import { close } from "../pool-settle/pool-settle.ts";
import { checkRound, conflictRound, feedbackRound, recordStackBase, roundsLeft } from "../queue/queue-transitions.ts";
import { conflictRoundLeft, type ConflictOn } from "../queue/queue-conflict-rounds.ts";
import { standingFindings } from "../pool/standoff/pool-feedback-round-end.ts";
import { rerunCancelledGate } from "../pool-checks/pool-cancelled-gate.ts";
import { conflictLines } from "../pool-settle/pool-outcome.ts";
import { isWatched, mergesBase } from "../board-view/pull-status-and-notes.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { afterConflictCleared, stackBaseIn } from "../stacked-pulls/stack-rebase.ts";
import { recordBlockAsked } from "../queue/queue-pull-heads.ts";
import { markBlocks, type ApprovedPull } from "../queue/run-log.ts";
import { blocksToAnswer, type StaleBlock } from "../board-view/stale-block.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { startStandoffRound } from "../pool/standoff/pool-standoff.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { type CheckAnswer } from "../pool-checks/pool-checks.ts";
import { type RoundOptions } from "../queue/queue-cap.ts";
import { type QueueAnswer } from "../pool-merge-queue/pool-merge-queue.ts";
import { type ForeignReds } from "../pool-checks/pool-foreign-checks.ts";
import { type EndedPull } from "./feedback-flags.ts";
import { finishedNow } from "./run-state.ts";
import { recordAsks, type Mend } from "../review-blocks/ask-worker.ts";
import { keepPassRecord, recordQueueAnswer, recordWithoutRound } from "./feedback-records.ts";

/** What one finished run's reads are answered with: the pool, the run's read of its pull requests, the foreign reds, and the records the pass keeps for runs that move on (HEY-194). */
export type ReadRunPass = Readonly<{ ctx: PoolContext; scope: string | null; read: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }; foreign: ForeignReds; recorded: string[]; ended: Map<string, EndedPull> }>;

/**
 * What the watch does about a finished run's open pull requests once it has recorded what it read: a conflict that was resolved is forgotten, and the rerun of a cancelled gate is asked for, by the full watch alone, whose `scope` is null: a refused rerun is counted by watch. `ctx` is the pool, `entry` the run and `open` its open pull requests.
 * A run a person stopped, one the tracker settled and one that ended with nothing more to do are left alone, as the base merge leaves them (`mergesBase`).
 */
export async function answerReadPulls({ ctx, scope }: ReadRunPass, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  clearResolvedConflict(ctx, entry, open);
  if (scope === null && mergesBase(entry) && !(await rerunCancelledGates(ctx, entry, open))) return undefined;
  return finishedNow(ctx, entry);
}

async function rerunCancelledGates(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<boolean> {
  for (const pull of open) {
    if (finishedNow(ctx, entry) === undefined) return false;
    await rerunCancelledGate(ctx, entry, pull);
  }
  return true;
}

/**
 * The stale blocks of run `key` that the board starts a round for in this watch (A11-352, {@link blocksToAnswer}), read from the heads this watch has just recorded. A pull request the reviewer's own line in `asked` already names is answered
 * by that round, and one whose head a re-review is under way for is left to the reviewer, whose verdict may lift the block or open a stand-off. One the reviewer asks a decision over is left to the person. PURE apart from the read of the queue.
 * @param ctx the pool
 * @param key the ticket key of the run
 * @param asked the lines the reviewer asks with
 */
export function blocksToAskNow(ctx: PoolContext, key: string, asked: readonly string[]): readonly StaleBlock[] {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (current === undefined) return [];
  const rereviewing = ({ url, head }: StaleBlock): boolean => {
    const read = ctx.pullReads.get(url);
    return read?.head === head && (read.rereview === true || read.decision !== undefined);
  };
  return blocksToAnswer(current, ctx.now()).filter((block) => !asked.some((line) => line.includes(block.url)) && !rereviewing(block));
}

/** What one pass of the watch read that a feedback round is queued from. */
type RoundToQueue = Readonly<{
  lines: readonly string[]; blocks: readonly StaleBlock[]; reviewer: readonly string[]; requested: readonly ApprovedPull[]; mends: Mend[]; checks: CheckAnswer; removals: QueueAnswer; readable: readonly { url: string; read: PullFeedback }[];
}>;

/**
 * Queue the round that answers `lines` for the finished run of `entry`, over the pool `ctx`, and record what it answers; false when the run moved on, or stopped being watched, while the findings were read, so that nothing is marked as asked with no round queued.
 * The reviewer's asks (`requested` and `mends`) are marked here alone, right after the round is queued (HEY-417).
 * `blocks` are the stale ones the board asks about itself, `reviewer` the lines its reviewer asks with and `requested` the heads it requested changes on in them (a round of nothing but those and stale blocks is marked for an approval to end, HEY-363); `checks`, `removals` and `readable` are what the pass read.
 */
export async function queueFeedbackRound(ctx: PoolContext, entry: Entry, { lines, blocks, reviewer, requested, mends, checks, removals, readable }: RoundToQueue): Promise<boolean> {
  const findings = await standingFindings(ctx, blockedByRound(entry, reviewer, blocks));
  if (!isStillWatched(ctx, entry)) {
    keepPassRecord(ctx, entry, { checks, removals });
    return false;
  }
  recordAnswered(ctx, entry, { blocks, removals });
  const round = { key: entry.ticket.key, at: ctx.now() };
  update(ctx, (queue) => feedbackRound(queue, round.key, { feedback: lines.join("\n"), now: round.at, heads: checks.heads, options: { ...conflictAware(ctx, checksRoundOptions(checks, lines), { readable, lines }), findings, stateOnly: isNobodysWord(entry, { reviewer, blocks, readable }) } }));
  markAnswered(ctx, round, { lines, blocks, requested, mends });
  return true;
}

/** Whether the run of `entry` is, as the queue of `ctx` holds it now, one a feedback round is queued for. */
function isStillWatched(ctx: PoolContext, entry: Entry): boolean {
  const current = finishedNow(ctx, entry);
  return current !== undefined && isWatched(current);
}

/** Marks what the round just queued asks, on the board `ctx`: the reviewer's asks (`requested` and `mends`) as asked, and the `round` as one an approval ends when its `lines` are only for those and the stale `blocks`. */
function markAnswered(ctx: PoolContext, round: Readonly<{ key: string; at: number }>, { lines, blocks, requested, mends }: Pick<RoundToQueue, "lines" | "blocks" | "requested" | "mends">): void {
  recordAsks(ctx, { requested, mends });
  markIfOnlyBlocks(ctx, round, { lines, answered: [...requested, ...blocks] });
}

/** Keep on the board `ctx` what the round of `entry` answers: the merge queue's `removals`, and the stale `blocks` the board asked about. */
function recordAnswered(ctx: PoolContext, entry: Entry, { blocks, removals }: Pick<RoundToQueue, "blocks" | "removals">): void {
  recordQueueAnswer(ctx, entry, removals.heads);
  if (blocks.length > 0) update(ctx, (queue) => recordBlockAsked(queue, entry.ticket.key, Object.fromEntries(blocks.map(({ url, head }) => [url, head]))));
}

/**
 * Mark the round just queued, on the board `ctx`, as one an approval ends when every line of it is for the requested changes of a pull request.
 * @param ctx the pool
 * @param round the round's ticket and when it was queued
 * @param given what the round answers
 * @param given.lines the lines of feedback it answers
 * @param given.answered the pull requests and heads whose requested changes a line is for
 */
function markIfOnlyBlocks(ctx: PoolContext, round: Readonly<{ key: string; at: number }>, { lines, answered }: Readonly<{ lines: readonly string[]; answered: readonly ApprovedPull[] }>): void {
  if (lines.length === answered.length) update(ctx, (queue) => markBlocks(queue, round, answered.map(({ url, head }) => ({ url, head }))));
}

/**
 * Whether the round for `entry` answers only states a merge settles (HEY-305): no line of the `reviewer`, no stale block of `blocks`, and no open pull request of `readable` with review feedback newer than the run's end. PURE.
 */
const isNobodysWord = (entry: Entry, { reviewer, blocks, readable }: Pick<RoundToQueue, "reviewer" | "blocks" | "readable">): boolean => reviewer.length === 0 && blocks.length === 0
  && !readable.some(({ read }) => read.state === "open" && read.feedbackAt !== null && read.feedbackAt > (entry.finishedAt ?? 0));

/** The pull requests of `entry` whose block a round asks the worker to answer: those a line of the `reviewer` names, and those of the stale `blocks`. PURE. */
const blockedByRound = (entry: Entry, reviewer: readonly string[], blocks: readonly StaleBlock[]): string[] =>
  openPulls(entry).map(({ url }) => url).filter((url) => blocks.some((block) => block.url === url) || reviewer.some((line) => line.includes(`${url} at `)));

/** Whether the round's only feedback is the red checks that count toward no cap (A11-343): nothing else (a review, a conflict, a removal) asks for it. PURE.
 * @param checks the answer on the red checks of a pass
 * @param lines the lines of feedback the round answers
 */
const answersOnlyUncounted = (checks: CheckAnswer, lines: readonly string[]): boolean => checks.uncounted && lines.length === 1 && lines[0] === checks.feedback;

/** How a round for a pass whose only feedback is `checks`' red checks that count toward no cap is answered (A11-343): the round is the worker's and counts toward nothing. A round that answers only checks which count toward no cap is not one of the board's own rounds, so a run that has used them goes to the planner and not to a person.
 * @param checks the answer on the red checks of a pass
 * @param lines the lines of feedback the round answers
 */
const checksRoundOptions = (checks: CheckAnswer, lines: readonly string[]): RoundOptions => ({ uncounted: answersOnlyUncounted(checks, lines) });

/** `options` with the conflicts the round answers when they are all it answers, so it is not one of the board's own rounds (A11-374): the run has one line of feedback, the conflict lines of its pull requests. PURE apart from the read of the base merges.
 * @param ctx the pool
 * @param options the round's options, which this extends
 * @param given the pull requests read and the round's feedback lines
 * @param given.readable the pull requests read, with what each said
 * @param given.lines the lines of feedback the round answers
 */
function conflictAware(ctx: PoolContext, options: RoundOptions, { readable, lines }: { readable: readonly { url: string; read: PullFeedback }[]; lines: readonly string[] }): RoundOptions {
  const conflictOnly = lines.length === 1 ? conflictOnlyOf(ctx, readable, lines[0]) : undefined;
  return conflictOnly === undefined ? options : { ...options, conflictOnly };
}

/**
 * The conflicts a round answers when they are all it answers (A11-374), by pull request, with the commit each one's base was at when the board listed its files: `feedback` is the run's whole feedback in one line, and it names conflicts alone when it
 * is the conflict lines of `readable` and no review feedback beside them. Undefined when it is anything else, or no pull request conflicts. PURE apart from the read of the base merges.
 * @param ctx the pool
 * @param readable the pull requests read, with what each said
 * @param feedback the run's whole feedback, in one line
 */
function conflictOnlyOf(ctx: PoolContext, readable: readonly { url: string; read: PullFeedback }[], feedback: string): ConflictOn | undefined {
  if (feedback !== conflictLines(readable, ctx.baseMerges)) return undefined;
  const conflicting = readable.filter(({ read }) => read.state === "open" && read.conflicting);
  if (conflicting.length === 0) return undefined;
  return Object.fromEntries(conflicting.map(({ url }) => [url, { base: ctx.baseMerges.get(url)?.baseSha ?? null, files: ctx.baseMerges.get(url)?.files }]));
}

/** Route the stand-off the run holds now (A11-290), read afresh: the reviewer lines above may have just recorded it. Returns whether a round was queued.
 * @param ctx the pool
 * @param key the ticket key of the run
 */
export function routeStandoff(ctx: PoolContext, key: string): boolean {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === key);
  return current !== undefined && current.phase === "finished" && startStandoffRound(ctx, current);
}

/** Whether this pass starts a round of the run's worker for something other than a conflict: new review feedback on a watched run, or any of `lines` (red checks, the merge queue's removals, a reviewer's request). PURE.
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 * @param lines the lines of feedback, null where there is none
 */
export function startsAnotherRound(entry: Entry, readable: readonly { url: string; read: PullFeedback }[], lines: readonly (string | null)[]): boolean {
  const since = entry.finishedAt ?? 0;
  const newFeedback = isWatched(entry) && readable.some(({ read }) => read.state === "open" && read.feedbackAt !== null && read.feedbackAt > since);
  return newFeedback || lines.some((line) => line !== null);
}

/**
 * Clear the conflict a stacked run records with its blocker's branch (A11-116, A11-150) once the branch no longer conflicts with its base: every open pull
 * request of the run in the stacked repository reads mergeable. A person's own merge, or a worker's round that has since ended, resolves it without atomaut's
 * merge ever being made, and the board would say "Resolving a conflict" for ever. A pull request GitHub is still computing (`UNKNOWN`) is not mergeable yet. The
 * record keeps the run branched from the head that conflicted, as a merge by a worker does (`afterConflictCleared`), so that head is not merged again.
 * @param ctx the pool
 * @param entry the finished run
 * @param open the run's open pull requests
 */
function clearResolvedConflict(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): void {
  const record = entry.stackBase;
  if (record?.conflict === undefined) return;
  const stacked = openPulls(entry).filter((pr) => pr.repo === record.repo);
  const mergeable = stacked.length > 0 && stacked.every(({ url }) => open.find((pull) => pull.url === url)?.read.mergeable === true);
  if (mergeable) update(ctx, (queue) => recordStackBase(queue, entry.ticket.key, afterConflictCleared(stackBaseIn(queue, entry.ticket.key, record))));
}

type ResumeAnswers = Readonly<{ readable: readonly { url: string; read: PullFeedback }[]; checks: CheckAnswer; removals: QueueAnswer }>;

type ResumeRound = Readonly<{ checks: CheckAnswer; removals: QueueAnswer; feedback: string; lines: readonly string[]; red: readonly string[]; conflictOnly: ConflictOn | undefined }>;

/**
 * Resume a run the board does not watch, one `watchFeedback` found a conflict or red checks on (A11-89, A11-154): only those wake it. A conflict needs a round left, and queues
 * nothing at the cap; red checks at the cap hand the run to a person, whatever it ended on, and close nothing. Its workspace is closed first, because a second workspace would take
 * the same herdr name (`queue.ts` `retry`). Refused, the run stays parked and the next watch asks again. Returns whether a round was queued. A round that answers only a conflict answers no review, so it is not one of the board's own rounds. The run is read again once its workspace is closed, since it may have been dismissed or retried meanwhile, and then no round starts.
 * @param ctx the pool
 * @param entry the finished run
 * @param answers what the pass read and answered
 * @param answers.readable the pull requests read, with what each said
 * @param answers.checks the answer on the red checks of the pass
 * @param answers.removals the answer on the merge queue of the pass
 */
export async function resumeUnwatched(ctx: PoolContext, entry: Entry, answers: ResumeAnswers): Promise<boolean> {
  const round = roundToResume(ctx, entry, answers);
  if (round === undefined) return false;
  if (!(round.conflictOnly === undefined ? roundsLeft(entry) : conflictRoundLeft(entry, round.conflictOnly))) return roundNotQueued(ctx, entry, round);
  if (!(await closeForRound(ctx, entry, round))) return false;
  return queueClosedRound(ctx, entry, round);
}

function roundToResume(ctx: PoolContext, entry: Entry, { readable, checks, removals }: ResumeAnswers): ResumeRound | undefined {
  const red = [checks.feedback, removals.feedback].filter((line): line is string => line !== null);
  const lines = [conflictLines(readable, ctx.baseMerges), removals.conflict, ...red].filter((line): line is string => line !== null);
  if (lines.length === 0) {
    recordWithoutRound(ctx, entry, { checks, removals });
    return undefined;
  }
  const feedback = lines.join("\n");
  const conflictOnly = red.length === 0 && removals.conflict === null ? conflictOnlyOf(ctx, readable, feedback) : undefined;
  return { checks, removals, feedback, lines, red, conflictOnly };
}

function roundNotQueued(ctx: PoolContext, entry: Entry, round: ResumeRound): boolean {
  if (round.red.length === 0) return recordedWithoutRound(ctx, entry, round);
  const { now } = ctx;
  recordQueueAnswer(ctx, entry, round.removals.heads);
  update(ctx, (queue) => checkRound(queue, entry.ticket.key, { feedback: round.feedback, now: now(), heads: round.checks.heads }));
  return false;
}

function recordedWithoutRound(ctx: PoolContext, entry: Entry, round: ResumeRound): boolean {
  recordWithoutRound(ctx, entry, { checks: round.checks, removals: round.removals });
  return false;
}

async function closeForRound(ctx: PoolContext, entry: Entry, round: ResumeRound): Promise<boolean> {
  const key = entry.ticket.key;
  try {
    await close(ctx, key);
    return stillFinishedAfterClose(ctx, entry, round);
  } catch (err) {
    log(`${key}: its workspace could not be closed, so the ${round.red.length === 0 ? "conflict" : "red checks"} round was not started (${err instanceof Error ? err.message : String(err)})`);
    return recordedWithoutRound(ctx, entry, round);
  }
}

function stillFinishedAfterClose(ctx: PoolContext, entry: Entry, round: ResumeRound): boolean {
  if (finishedNow(ctx, entry) !== undefined) return true;
  keepPassRecord(ctx, entry, { checks: round.checks, removals: round.removals });
  return false;
}

function queueClosedRound(ctx: PoolContext, entry: Entry, round: ResumeRound): boolean {
  const { now } = ctx;
  recordQueueAnswer(ctx, entry, round.removals.heads);
  update(ctx, (queue) => checkRound(queue, entry.ticket.key, { feedback: round.feedback, now: now(), heads: round.checks.heads, options: { ...checksRoundOptions(round.checks, round.lines), ...(round.conflictOnly === undefined ? {} : { conflictOnly: round.conflictOnly }) } }));
  return true;
}

/**
 * Start the round that merges a stacked branch's conflicting base in, for a finished run the sweep found conflicting with its blocker's moved branch (A11-150).
 * A run the board watches takes it as {@link feedbackRound} does, so at the round cap (reached only by a conflict at a base that did not move, A11-374) the run goes to the cap round's deciding agent with the conflict named (A11-495). Any other run the board
 * resumes on a conflict takes it as {@link conflictRound} does, which queues nothing at the cap. `on` is what each pull request conflicts with.
 * @param ctx the pool
 * @param key the ticket key of the run
 * @param options the conflict lines the round answers, and what each pull request conflicts with
 * @param options.feedback the conflict lines the round answers
 * @param options.on what each pull request conflicts with, by its URL
 */
export function startStackConflictRound(ctx: PoolContext, key: string, options: Readonly<{ feedback: string; on: ConflictOn }>): void {
  const { feedback, on } = options;
  const { now } = ctx;
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  update(ctx, (queue) => (isWatched(entry) ? feedbackRound(queue, key, { feedback, now: now(), heads: undefined, options: { conflictOnly: on, stateOnly: true } }) : conflictRound(queue, key, { feedback, now: now(), on })));
}
