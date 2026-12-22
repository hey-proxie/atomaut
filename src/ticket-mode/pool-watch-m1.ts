/**
 * Split out of `src/ticket-mode/pool-watch.ts` so every part stays within 500 lines (max-lines burndown, module 34 declarations).,Moved: ageCiHolds, answersOnlyUncounted, blocksToAskNow, checksRoundOptions, clearOverStaleBlocks, clearResolvedConflict, closeLeftWorkspace, conflictOnlyOf, dialogAnswered, dropUnwatched, endIfPublishMissed, endIfWriterMissed, finishWriterOutcome, finishedNow, flagMerge, keepPassRecord, madeThisPass, newOutcome, noteWaits, publishStopped, readFeedback, readFlowOrNull, recordQueueAnswer, recordWithoutRound, resumeUnwatched, selfLoginOf, stallLine, startStackConflictRound, stoppedWithNoOutcome, stoppedWithoutOutcome, stoppedWorking, unreadableLine, waitSeamsOf, watchAllowance. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { herdrRefusal } from "./pool-herdr.ts";
import {
  log, missedAgain, publishPlace, runMembers, runPlace, update, updateEach, writerPlace,
} from "./pool-state.ts";
import { close } from "./pool-settle.ts";
import { type RunPlace } from "./pool-paths.ts";
import {
  checkRound, conflictRound, feedbackRound, keepCheckHeads, recordCheckHeads, recordStackBase,
  roundsLeft,
} from "./queue/queue-transitions.ts";
import { conflictRoundLeft, type ConflictOn } from "./queue/queue-conflict-rounds.ts";
import { answerStartDialog } from "./pool-start.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import { untoldDecline } from "./pool-decline.ts";
import { join } from "node:path";
import { OUTCOME_FILE } from "./worker-files.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { conflictLines, parseOutcome } from "./pool-outcome.ts";
import { isWatched } from "./board-view/pull-status-and-notes.ts";
import {
  BACKGROUND_GONE, BACKGROUND_GONE_MS, type Entry, proposedEdit, type PublishRun, SETTLED,
  type WorkingNote, type WriterRun, type WrittenOutcome,
} from "./queue/queue-entries-and-outcomes.ts";
import { sessionResultsFrom } from "./session-answers.ts";
import { fleetJobStatusVia, fleetLeasesVia, type WaitSeams } from "./wait-on/wait-read.ts";
import { FLEET_COMMAND_HINT, isSpawnFailure } from "./wait-on/wait-text.ts";
import { readsFleetClient, subjectOf, type Wait } from "./wait-on/wait-types.ts";
import {
  holdAllowance, holdChanges, readAllowance, releaseAllowance, resumeAfterReset,
} from "./allowance.ts";
import { endPublish, endWriter, finishWriter } from "./pool-board-runs.ts";
import { finishCheckRun } from "./pool-check-runs.ts";
import { isCheckRun } from "./after-merge/verify.ts";
import { afterConflictCleared, stackBaseIn } from "./stack-rebase.ts";
import { recordStaleBlock } from "./queue/queue-pull-heads.ts";
import { blocksToAnswer, isStaleBlockNote, type StaleBlock } from "./board-view/stale-block.ts";
import { isReviewerDialogNote } from "./board-view/reviewer-dialog-note.ts";
import { recordReviewerDialog } from "./queue/queue-reviewer-dialog.ts";
import { isDecisionVerdictNote } from "./decision-verdict.ts";
import { recordDecisionVerdict } from "./queue/queue-decision-verdict.ts";
import { holdStarts, releaseStarts } from "./queue.ts";
import { openPulls } from "./board-view/view-types-and-filters.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { type PoolContext } from "./pool-context.ts";
import { readFeedbackOf } from "./read-feedback.ts";
import { recordWaits } from "./queue/queue-long-waits.ts";
import { recordReservations } from "./queue/queue-reserve.ts";
import { noteWaitDay } from "./wait-days/file.ts";
import { noteSpans } from "./span-record/note.ts";
import { ageHolds } from "./ci-spend/hold.ts";
import { readEach } from "./pool-reads.ts";
import { type CheckAnswer } from "./pool-checks.ts";
import type { RoundOptions } from "./queue/queue-cap.ts";
import { type QueueAnswer } from "./pool-merge-queue.ts";
import { keepQueueHeads, recordQueueHeads } from "./queue/queue-merge-queue.ts";
import { mergeNote } from "./board-view/not-merging.ts";
import { recordMergeNote } from "./queue/queue-merge-note.ts";
import type { MergeFlow } from "../plugins/contracts/code-host.ts";

/**
 * The GitHub account the workers use, or null when it could not be read, saying so on the log once.
 * @param ctx the pool's context
 */
export async function selfLoginOf(ctx: PoolContext): Promise<string | null> {
  const self = ctx.ownLogin.value ?? await ctx.ownLogin.readOnce(ctx.codeHost);
  if (self === null) log("the GitHub account the workers use could not be read, so no pull request's feedback was read");
  return self;
}

/**
 * The feedback on every open pull request of the `finished` runs, read a few at a time (A11-356). The reads take time, and a run that stopped, was dismissed or was handed a round meanwhile is not acted on with what was read before it: it is left
 * out, and the others are returned as the queue holds them now.
 */
export async function readFeedback(ctx: PoolContext, finished: readonly Entry[], self: string): Promise<{ entry: Entry; reads: { url: string; read: PullFeedback | null }[] }[]> {
  const pulls = finished.flatMap((entry) => openPulls(entry).map(({ url }) => ({ entry, url })));
  const answers = await readEach(pulls, ({ url }) => readFeedbackOf(ctx, url, self));
  return finished.flatMap((entry) => {
    const current = finishedNow(ctx, entry);
    return current === undefined ? [] : [{ entry: current, reads: pulls.flatMap(({ entry: owner, url }, at) => (owner === entry ? [{ url, read: answers[at] }] : [])) }];
  });
}

/**
 * Record on each queued run which ticket it waits on and since when (`recordWaits`), and which has waited on files long enough to hold a reservation (`recordReservations`, A11-556, after `tickets.overlapReserveMinutes` of `ctx.settings`).
 * The queue of `ctx.store` is written only when a wait began, changed or ended. The waits are then folded into the day record (`noteWaitDay`, HEY-33), which outlasts them, and the tickets with no run that hold runs back into the span records (`noteSpans`, HEY-48), which `doctor` decides A11-347's check from.
 */
export function noteWaits(ctx: PoolContext): void {
  const queue = ctx.store.get();
  const at = ctx.now();
  const next = recordReservations(recordWaits(queue, at), at, ctx.settings.overlapReserveMinutes * 60_000);
  if (next !== queue) ctx.store.set(next);
  noteWaitDay(ctx, next, at);
  noteSpans(ctx, { queue: next, at });
}

/**
 * What was read of a wait belongs to a run that is still running: a run that ended or was stopped leaves nothing behind.
 * @param reads the runs' read marks, by label
 * @param watched the labels watched this pass
 */
export function dropUnwatched<T>(reads: Map<string, T>, watched: ReadonlySet<string>): void {
  for (const name of reads.keys()) if (!watched.has(name)) reads.delete(name);
}

/**
 * Whether the run's agent has stopped working: its pane reads idle, or it reads done. PURE.
 * @param seen the pane's status as it was read
 * @returns whether the agent has stopped working
 */
export function stoppedWorking(seen: string): boolean {
  return seen === "idle" || seen === "done";
}

/**
 * Read whether a running run's worker is out of Claude allowance, on the status this pass read, and hold or release it as Waiting: allowance on every member of the run (A11-434). Each change is logged once.
 * A run held holds every start until its reset, and is resumed once the reset has passed (`resumeAfterReset`). True while it is held: the caller neither ends it nor treats its limit menu as a dialog.
 */
export async function watchAllowance(ctx: PoolContext, entry: Entry, seen: string): Promise<boolean> {
  const read = await readAllowance(ctx, entry, runPlace(ctx, entry), seen);
  const current = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (current?.phase !== "running") return false;
  const who = entry.batch ?? entry.ticket.key;
  // What cannot be read now keeps the hold the run has: only a read that says the allowance is not spent drops it.
  if (read.state === "unknown") {
    if (current.allowance !== undefined) await resumeAfterReset(ctx, current, runPlace(ctx, current), seen);
    return current.allowance !== undefined;
  }
  if (read.state === "clear") {
    if (current.allowance === undefined) return false;
    updateEach(ctx, runMembers(ctx, current), releaseAllowance);
    // The allowance is the account's: a run that answered again says it is back for every run, so the hold on starts goes with it.
    update(ctx, releaseStarts);
    log(`${who} is no longer out of Claude allowance: its hold and the hold on starts are dropped`);
    return false;
  }
  const { spent } = read;
  if (current.allowance === undefined) log(`${who} is out of Claude allowance until ${new Date(spent.until).toISOString()}: held as Waiting: allowance, not ended ("${spent.text}")`);
  const at = ctx.now();
  if (holdChanges(current, spent)) updateEach(ctx, runMembers(ctx, current), (queue, member) => holdAllowance(queue, member, spent, at));
  // The allowance is the account's, not the run's: no other run starts until the reset, and the run is resumed once it has passed.
  const queue = ctx.store.get();
  if (holdStarts(queue, spent) !== queue) update(ctx, (latest) => holdStarts(latest, spent));
  const held = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (held?.allowance !== undefined) await resumeAfterReset(ctx, held, runPlace(ctx, held), seen);
  return true;
}

/**
 * Whether a running agent with no outcome file has stopped: it is done, or it went idle after it was seen working. An idle agent whose decline of a safety prompt it has not
 * been told of is not over: the message is what it waits for (A11-174). PURE.
 */
export function stoppedWithNoOutcome(ctx: PoolContext, entry: Entry, seen: string): boolean {
  if (seen === "done") return true;
  if (seen !== "idle" || entry.seenWorking !== true) return false;
  return !untoldDecline(ctx, entry);
}

/**
 * The log line of a declared wait the board has failed to read three times in a row (HEY-187): what is wrong, what happens next, and, when the program could not start, which setting to change. The wait still runs to its deadline. PURE.
 * @param said the run (`who`), the item (`wait`) and why it could not be read (`why`), and the deadline (`until`, in milliseconds) the wait still runs to
 */
export function unreadableLine(said: Readonly<{ who: string; wait: Wait; why: string; until: number }>): string {
  const { who, wait, why, until } = said;
  const hint = readsFleetClient(wait) && isSpawnFailure(why) ? `: ${FLEET_COMMAND_HINT}` : "";
  return `${who} cannot read its wait on ${subjectOf(wait)}: ${why}; it will wait to ${new Date(until).toISOString()}${hint}`;
}

/** The log line of a run first marked stalled on its `working` note: which of the reasons stalled it (A11-85, A11-236, A11-245). PURE. */
export function stallLine(who: string, note: WorkingNote, stallMinutes: number): string {
  if (note.stallReason === BACKGROUND_GONE) return `${who} wrote working with no background work running for ${BACKGROUND_GONE_MS / 60_000} minutes, so nothing will wake it: marked stalled, and told once to check its background work: ${note.reason}`;
  if (note.waits !== undefined && note.stallReason !== undefined) return `${who} is stalled on its declared wait (${note.stallReason}): ${note.reason}`;
  // The only other reason a note carries is the one that names what it waited on past the end of its wait.
  if (note.stallReason !== undefined) return `${who} was waiting on background work and has been idle past the end of its wait, with no newer outcome (${note.stallReason}): ${note.reason}`;
  return `${who} has been idle for ${stallMinutes} minutes or more since it wrote working, with no newer outcome: ${note.reason}`;
}

/**
 * What the board reads a run's declared wait with: the code host, the tracker, the `fleet` program and the session's answers, or the seams a test gave. The answers are those given for THIS declaration (the note's `at`) to any
 * ticket of the run, so an answer given for an earlier declaration never finishes a later one (A11-275).
 */
export function waitSeamsOf(ctx: PoolContext, entry: Entry, note: WorkingNote): WaitSeams {
  const { codeHost, source, deps, settings } = ctx;
  const keys = runMembers(ctx, entry).map((member) => member.ticket.key);
  return {
    codeHost, source, now: ctx.now, stuckTold: (key) => note.stuckTold?.includes(key) === true, fleetJobStatus: deps.waitSeams?.fleetJobStatus ?? fleetJobStatusVia({ command: settings.fleetCommand }),
    fleetLeases: deps.waitSeams?.fleetLeases ?? fleetLeasesVia({ command: settings.fleetCommand }), sessionResult: sessionResultsFrom(settings.stateDir, keys, note.at),
    ...(deps.waitSeams?.readTimeoutMs === undefined ? {} : { readTimeoutMs: deps.waitSeams.readTimeoutMs }),
  };
}

/**
 * Close the workspace of a parked run herdr no longer lists an agent for, by its id, as it is unparked (A11-154): left open, it would keep the run's herdr name and Claude session,
 * and the round that starts next would open beside it. A workspace that is gone already is no refusal worth saying; any other is logged, and the run is unparked as it was.
 */
export function closeLeftWorkspace(ctx: PoolContext, entry: Entry): void {
  const { workspace } = entry;
  if (workspace === undefined) return;
  // Asked beside the pass (A11-282): the pass's fill waits for it, so the round that starts next never opens beside it.
  closeWorkspaceLater(ctx, workspace, (err) => {
    if (!herdrRefusal(err).includes("workspace_not_found")) log(`${entry.ticket.key}: its workspace ${workspace} could not be closed as the run was unparked (${herdrRefusal(err)})`);
  });
}

/**
 * The outcome a parked run's worker wrote after the run parked, or null. A file written before then, or one that says what the run parked on,
 * is the old outcome: the run parked on it. The board's `refused` mark on a kind it refused is never stored, so it is set aside for the comparison too (A11-489).
 */
export function newOutcome(ctx: PoolContext, entry: Entry): WrittenOutcome | null {
  const path = join(runPlace(ctx, entry).dir, OUTCOME_FILE);
  if (!existsSync(path) || statSync(path).mtimeMs <= (entry.finishedAt ?? 0)) return null;
  const outcome = parseOutcome(readFileSync(path, "utf8"), { talk: entry.talk === true });
  // A proposed edit is stored with the ticket's text the board read: the file never holds that, so it is set aside for the comparison (A11-91).
  const edit = proposedEdit(entry);
  const stored = edit === undefined ? entry.outcome : { ...entry.outcome, edit: { ...edit, base: undefined } };
  return JSON.stringify({ ...outcome, refused: undefined }) === JSON.stringify(stored) ? null : outcome;
}

/**
 * A new-ticket run whose status the listing lacks: its agent exited, and a run missed again is ended.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the listing's status, or undefined when the listing lacks it
 */
export function endIfWriterMissed(ctx: PoolContext, run: WriterRun, seen: string | undefined): void {
  const { name } = writerPlace(ctx, run);
  if (missedAgain(ctx, name)) endWriter(ctx, run, `its agent exited: ${seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace"}`);
}

/**
 * A run's start dialog, answered without holding the loop (A11-282): the misses and starts the status reads, and the dialog of a sitting run answered.
 * @param ctx the pool
 * @param place where the run's files live
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, its dialog answered
 */
export async function dialogAnswered(ctx: PoolContext, place: RunPlace, seen: string): Promise<boolean> {
  ctx.misses.delete(place.name);
  if (["working", "idle", "done"].includes(seen)) ctx.startedHere.delete(place.name);
  return !["working", "idle", "done"].includes(seen) && await answerStartDialog(ctx, place);
}

/**
 * A new-ticket run's outcome file, read once: a check run is finished as a check run, and any other as a writer. Only while the run is not already finishing.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param place where the run's files live
 */
export function finishWriterOutcome(ctx: PoolContext, run: WriterRun, place: RunPlace): void {
  if (ctx.finishing.has(run.id)) return;
  const outcomePath = join(place.dir, OUTCOME_FILE);
  void (isCheckRun(run.mode) ? finishCheckRun(ctx, run, readFileSync(outcomePath, "utf8")) : finishWriter(ctx, run, place, readFileSync(outcomePath, "utf8")));
}

/**
 * Whether a quick run's agent has stopped with no outcome: it is done, or it went idle after it was seen working. A grill run never stops this way:
 * its agent ending its turn with no outcome is a question it waits on (A11-129).
 */
export function stoppedWithoutOutcome(run: WriterRun, seen: string): boolean {
  if (run.mode === "grill") return false;
  return seen === "done" || (seen === "idle" && run.seenWorking === true);
}

/**
 * The publish run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended.
 * @param ctx the pool
 * @param publish the publish run as the queue holds it
 * @param seen the listing's status, or undefined when the listing lacks it
 */
export function endIfPublishMissed(ctx: PoolContext, publish: PublishRun, seen: string | undefined): void {
  const { name } = publishPlace(ctx, publish);
  if (missedAgain(ctx, name)) endPublish(ctx, publish, { failure: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * Whether the publish run has stopped with no outcome to read: it reads done, or it went idle after it was seen working. PURE.
 * @param seams the pane's status as it was read (`seen`), and whether the run was seen working (`sawWorking`)
 * @param seams.seen the pane's status as it was read
 * @param seams.sawWorking whether the publish run was seen working since it started
 * @returns whether the publish run stopped with no outcome
 */
export function publishStopped(seams: { seen: string, sawWorking: boolean }): boolean {
  return seams.seen === "done" || (seams.seen === "idle" && seams.sawWorking);
}

/** One pass of the board has gone by for the runs held for their CI spend (A11-261). Written only when a hold changed. */
export function ageCiHolds(ctx: PoolContext): void {
  const before = ctx.store.get();
  const after = ageHolds(before);
  if (after !== before) ctx.store.set(after);
}

/**
 * The stale blocks of run `key` that the board starts a round for in this watch (A11-352, {@link blocksToAnswer}), read from the heads this watch has just recorded. A pull request the reviewer's own line in `asked` already names is answered
 * by that round, and one whose head a re-review is under way for is left to the reviewer, whose verdict may lift the block or open a stand-off. One the reviewer asks a decision over is left to the person. PURE apart from the read of the queue.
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

/** What the code host says of a repository's merge flow, or null when it could not say or threw. */
export async function readFlowOrNull(codeHost: PoolContext["codeHost"], repository: string): Promise<MergeFlow | null> {
  try {
    return (await codeHost.readMergeFlow?.(repository)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Clear the stale-block note (A11-213), the merge note (A11-291), the reviewer-dialog note (A11-221) and the decision note (HEY-82) of a finished run that has no pull request left open, or whose ticket the tracker settled: the watch below reads only runs with an open pull request, so a pull
 * request merged or closed since the note was set would leave it on the card. The status is already Completed or Cancelled; this keeps the card from quoting a block that is gone.
 */
export function clearOverStaleBlocks(ctx: PoolContext): void {
  for (const entry of ctx.store.get().entries) {
    const over = entry.phase === "finished" && (openPulls(entry).length === 0 || SETTLED.has(entry.trackerState ?? ""));
    if (over && isStaleBlockNote(entry.handedBack)) update(ctx, (queue) => recordStaleBlock(queue, entry.ticket.key, null, ctx.now()));
    if (over && entry.mergeNote !== undefined) update(ctx, (queue) => recordMergeNote(queue, entry.ticket.key, null, ctx.now()));
    if (over && isReviewerDialogNote(entry.handedBack)) update(ctx, (queue) => recordReviewerDialog(queue, entry.ticket.key, null, ctx.now()));
    if (over && isDecisionVerdictNote(entry.handedBack)) update(ctx, (queue) => recordDecisionVerdict(queue, { key: entry.ticket.key, note: null, now: ctx.now() }));
  }
}

/**
 * Flag a finished run whose open pull request is approved and green and that nothing merges (A11-291, {@link mergeNote}): a pull request that adds the repository's first merge flow reads Needs you the day it is approved, since no bot can merge it, and any
 * other once it has sat for an hour. The note becomes the run's `mergeNote`, which `runStatus` reads as Needs you while the board goes on watching the run, and goes again at the first watch that finds the pull request merging or merged. Written only when it changes.
 */
export function flagMerge(ctx: PoolContext, key: string): void {
  const { now, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  const next = recordMergeNote(store.get(), key, mergeNote(entry, now()), now());
  if (next !== store.get()) update(ctx, () => next);
}

/**
 * Clear the conflict a stacked run records with its blocker's branch (A11-116, A11-150) once the branch no longer conflicts with its base: every open pull
 * request of the run in the stacked repository reads mergeable. A person's own merge, or a worker's round that has since ended, resolves it without atomaut's
 * merge ever being made, and the board would say "Resolving a conflict" for ever. A pull request GitHub is still computing (`UNKNOWN`) is not mergeable yet. The
 * record keeps the run branched from the head that conflicted, as a merge by a worker does (`afterConflictCleared`), so that head is not merged again.
 */
export function clearResolvedConflict(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): void {
  const record = entry.stackBase;
  if (record?.conflict === undefined) return;
  const stacked = openPulls(entry).filter((pr) => pr.repo === record.repo);
  const mergeable = stacked.length > 0 && stacked.every(({ url }) => open.find((pull) => pull.url === url)?.read.mergeable === true);
  if (mergeable) update(ctx, (queue) => recordStackBase(queue, entry.ticket.key, afterConflictCleared(stackBaseIn(queue, entry.ticket.key, record))));
}

/**
 * Resume a run the board does not watch, one `watchFeedback` found a conflict or red checks on (A11-89, A11-154): only those wake it. A conflict needs a round left, and queues
 * nothing at the cap; red checks at the cap hand the run to a person, whatever it ended on, and close nothing. Its workspace is closed first, because a second workspace would take
 * the same herdr name (`queue.ts` `retry`). Refused, the run stays parked and the next watch asks again. Returns whether a round was queued.
 */
export async function resumeUnwatched(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[], checks: CheckAnswer, removals: QueueAnswer): Promise<boolean> {
  const { now } = ctx;
  const key = entry.ticket.key;
  const red = [checks.feedback, removals.feedback].filter((line): line is string => line !== null);
  const lines = [conflictLines(readable, ctx.baseMerges), removals.conflict, ...red].filter((line): line is string => line !== null);
  const feedback = lines.join("\n");
  if (lines.length === 0) {
    recordWithoutRound(ctx, entry, checks, removals);
    return false;
  }
  // A round that answers only a conflict answers no review, so it is not one of the board's own rounds (A11-374).
  const conflictOnly = red.length === 0 && removals.conflict === null ? conflictOnlyOf(ctx, readable, feedback) : undefined;
  if (!(conflictOnly === undefined ? roundsLeft(entry) : conflictRoundLeft(entry, conflictOnly))) {
    if (red.length > 0) {
      recordQueueAnswer(ctx, entry, removals.heads);
      update(ctx, (queue) => checkRound(queue, key, feedback, now(), checks.heads));
    } else recordWithoutRound(ctx, entry, checks, removals);
    return false;
  }
  try {
    await close(ctx, key);
    // The run is read again once herdr has closed the workspace: it may have been dismissed or retried meanwhile, and then there is no round to start.
    if (finishedNow(ctx, entry) === undefined) {
      keepPassRecord(ctx, entry, { checks, removals });
      return false;
    }
  } catch (err) {
    log(`${key}: its workspace could not be closed, so the ${red.length === 0 ? "conflict" : "red checks"} round was not started (${err instanceof Error ? err.message : String(err)})`);
    recordWithoutRound(ctx, entry, checks, removals);
    return false;
  }
  recordQueueAnswer(ctx, entry, removals.heads);
  update(ctx, (queue) => checkRound(queue, key, feedback, now(), checks.heads, { ...checksRoundOptions(checks, lines), ...(conflictOnly === undefined ? {} : { conflictOnly }) }));
  return true;
}

/** How a round for a pass whose only feedback is `checks`' red checks that count toward no cap is answered (A11-343): the round is the worker's and counts toward nothing. */
export const checksRoundOptions = (checks: CheckAnswer, lines: readonly string[]): RoundOptions => ({ uncounted: answersOnlyUncounted(checks, lines) });

/** Whether the round's only feedback is the red checks that count toward no cap (A11-343): nothing else (a review, a conflict, a removal) asks for it. PURE. */
const answersOnlyUncounted = (checks: CheckAnswer, lines: readonly string[]): boolean => checks.uncounted && lines.length === 1 && lines[0] === checks.feedback;

/**
 * The conflicts a round answers when they are all it answers (A11-374), by pull request, with the commit each one's base was at when the board listed its files: `feedback` is the run's whole feedback in one line, and it names conflicts alone when it
 * is the conflict lines of `readable` and no review feedback beside them. Undefined when it is anything else, or no pull request conflicts. PURE apart from the read of the base merges.
 */
export function conflictOnlyOf(ctx: PoolContext, readable: readonly { url: string; read: PullFeedback }[], feedback: string): ConflictOn | undefined {
  if (feedback !== conflictLines(readable, ctx.baseMerges)) return undefined;
  const conflicting = readable.filter(({ read }) => read.state === "open" && read.conflicting);
  if (conflicting.length === 0) return undefined;
  return Object.fromEntries(conflicting.map(({ url }) => [url, { base: ctx.baseMerges.get(url)?.baseSha ?? null, files: ctx.baseMerges.get(url)?.files }]));
}

/**
 * Record the reruns and the names the pass over a run's red checks made when it queued no round ({@link CheckAnswer.withoutRound}), and the removals from the merge queue it named or held ({@link QueueAnswer.withoutRound}). A finished run is
 * written only when they changed: a pass that routes a stand-off records first, since that round queues the run (HEY-132). A run that moved on while the pass was waiting keeps them through {@link keepPassRecord} (HEY-194, HEY-252).
 */
export function recordWithoutRound(ctx: PoolContext, entry: Entry, checks: CheckAnswer, removals: QueueAnswer): void {
  if (finishedNow(ctx, entry) === undefined) {
    keepPassRecord(ctx, entry, { checks, removals });
    return;
  }
  if (JSON.stringify(checks.withoutRound) !== JSON.stringify(entry.checkHeads ?? {})) update(ctx, (queue) => recordCheckHeads(queue, entry.ticket.key, checks.withoutRound));
  recordQueueAnswer(ctx, entry, removals.withoutRound);
}

/** The run `entry` is, as the queue holds it now, or undefined when it is no longer a finished run. */
export const finishedNow = (ctx: PoolContext, entry: Entry): Entry | undefined => {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return current?.phase === "finished" ? current : undefined;
};

/**
 * Record what the board did about a run's merge queue removals (`heads`, {@link QueueAnswer.heads}) before the round that answers them is queued. Written only when it changed, and only while the run is finished: a pass that finds the run
 * handed a round keeps what it made through {@link keepPassRecord} instead (HEY-194).
 */
export function recordQueueAnswer(ctx: PoolContext, entry: Entry, heads: QueueAnswer["heads"]): void {
  if (JSON.stringify(heads) !== JSON.stringify(entry.queueHeads ?? {})) update(ctx, (queue) => recordQueueHeads(queue, entry.ticket.key, heads));
}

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

/** The records of `after` that differ from the `before` the pass compared with, and that `held` (the record the queue holds now) has not moved on from since: a record the run's round set for the same URL stays. PURE. */
const madeThisPass = <T>(before: Readonly<Record<string, T>> | undefined, after: Readonly<Record<string, T>>, held: Readonly<Record<string, T>> | undefined): Record<string, T> => {
  const same = (one: T | undefined, other: T | undefined): boolean => JSON.stringify(one) === JSON.stringify(other);
  return Object.fromEntries(Object.entries(after).filter(([url, record]) => !same(record, before?.[url]) && same(held?.[url], before?.[url])));
};

/**
 * Start the round that merges a stacked branch's conflicting base in, for a finished run the sweep found conflicting with its blocker's moved branch (A11-150).
 * A run the board watches takes it as {@link feedbackRound} does, so at the round cap (reached only by a conflict at a base that did not move, A11-374) the run goes to the cap round's deciding agent with the conflict named (A11-495). Any other run the board
 * resumes on a conflict takes it as {@link conflictRound} does, which queues nothing at the cap. `on` is what each pull request conflicts with.
 */
export function startStackConflictRound(ctx: PoolContext, key: string, feedback: string, on: ConflictOn): void {
  const { now } = ctx;
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  update(ctx, (queue) => (isWatched(entry) ? feedbackRound(queue, key, feedback, now(), undefined, { conflictOnly: on }) : conflictRound(queue, key, feedback, now(), on)));
}
