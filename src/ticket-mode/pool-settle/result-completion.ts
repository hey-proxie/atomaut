// @ts-check

/** The board's completion of a worker's done: the tracker's complete or comment, the retries of a failed result write, and the review round's pull requests that decide it. */
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { repeatingStepOf, stepNamed } from "../board-view/steps/plan-steps/declaration.ts";
import { escalationReason } from "../decisions/escalation.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { postUnlessArchived } from "../missing-tickets/archived.ts";
import { MS_PER_SECOND } from "../outside-calls/attach-retry.ts";
import { isRetryableWrite, WRITE_GIVE_UP_MS, WRITE_RETRY_NOTE, writeWait } from "../outside-calls/result-write-retry.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, isSameRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { settleStep } from "../pr-state-machine/settle-and-review.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { clearMove } from "../queue/queue-entries-and-outcomes.ts";
import { recordPullStates } from "../queue/queue-transitions.ts";
import { noteWorking } from "../queue/queue-transitions/working-note.ts";
import { logEvent, shortReason } from "../queue/run-log.ts";
import type { TrackerWriteStep } from "../queue/run-log.types.ts";
import { clearPartial } from "../queue/steps/queue-next-step.ts";
import type { EditOutcome } from "./index.types.ts";
import { doneComment, resultComment } from "./pool-outcome.ts";
import type { CommentingContext, CompletingContext, DoneOutcome, HeldDone, ResultWriteFailure, WriteAttempt } from "./result-completion.types.ts";
import { end, refuseOnce } from "./run-end.ts";

/** Whether the tracker of `context` can complete a ticket. */
const canComplete = (context: PoolContext): context is CompletingContext => hasFeatures(context.source, "complete");

/** Whether the tracker of `context` can post a comment. */
const canComment = (context: PoolContext): context is CommentingContext => hasFeatures(context.source, "comment");

/**
 * The board's completion of a worker's `done` (A11-91): the ticket moves to its team's completed state and the reason and evidence are posted on it,
 * through the tracker's own `complete`. The ticket's record of its move is cleared once it is complete, so nothing puts it back. A refusal, by the
 * board's rules or by the tracker, ends the run for a person, and the ticket is left where it is. A write that fails on the network or on the tracker's side is tried again on later ticks, and the
 * run's outcome stays as the worker wrote it ({@link resultWriteFailed}, A11-304). A review round's `done` is judged by its pull requests first (A11-173). A tracker with no `complete` gets the result as a comment, and the run ends
 * `done` in the board's record ({@link didRecordDoneWithoutCompletion}, A11-491).
 * The merged states are recorded once the run is finished, which is when the card reads them: it says what completed the ticket without waiting for the next refresh.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote `done`
 * @param outcome the worker's `done` outcome
 */
export async function completeDone(context: PoolContext, entry: Entry, outcome: DoneOutcome): Promise<void> {
  const { attaching } = context;
  const { name } = runPlace(context, entry);
  const refusal = doneRefusal(context, entry);
  if (refusal !== null) return refuseOnce(context, entry, { refusal: `${refusal}: ${outcome.reason}` });
  if (attaching.has(name) || isWaitingToRetryWrite(context, name)) return;
  attaching.add(name);
  await completeHeld(context, entry, { outcome, name });
}

async function completeHeld(context: PoolContext, entry: Entry, { outcome, name }: HeldDone): Promise<void> {
  const key = entry.ticket.key;
  try {
    await completeWorkerDone(context, entry, outcome);
  } catch (error) {
    const failed = context.source.complete === undefined ? `the result of ${key} could not be posted on it` : `${key} could not be completed`;
    resultWriteFailed(context, entry, { err: error, reasonFor: (error) => `${failed} (${error}): ${outcome.reason}`, handBack: handedBackForWrite });
  } finally {
    context.attaching.delete(name);
  }
}

async function completeWorkerDone(context: PoolContext, entry: Entry, outcome: DoneOutcome): Promise<void> {
  const key = entry.ticket.key;
  const mergedStates = entry.review === undefined ? {} : await settleReviewDone(context, entry, outcome);
  if (mergedStates === null) return;
  const endedDone = canComplete(context) ? await didCompleteInTracker(context, entry, outcome) : await didRecordDoneWithoutCompletion(context, entry, outcome);
  if (!endedDone) return;
  if (Object.keys(mergedStates).length > 0) update(context, (queue) => recordPullStates(queue, new Map([[key, mergedStates]]), context.now()));
}

/**
 * The ticket completed through the tracker's own `complete`, its record of its move cleared so nothing puts it back, and the run ended on the worker's `done`. The tracker's note, when it will not complete the ticket, hands the run to a
 * person under the access item. A run stopped meanwhile is left as it is. Whether the run ended `done` here.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote `done`
 * @param outcome the worker's `done` outcome
 */
async function didCompleteInTracker(context: CompletingContext, entry: Entry, outcome: DoneOutcome): Promise<boolean> {
  const key = entry.ticket.key;
  const note = await completeOrComment(context, entry, outcome);
  if (!isSameRun(context, entry)) return false;
  if (note !== null) {
    end(context, entry, handedBackForWrite(`${key} was not completed (${note.trim()}): ${outcome.reason}`, "access"));
    return false;
  }
  update(context, (queue) => clearMove(queue, key));
  end(context, entry, outcome);
  return true;
}

/** The sign-off of the worker's result when the board records a `done` that its tracker cannot complete (A11-491), in place of the completion's. */
export const NOT_COMPLETED_NOTE = "Recorded as done by the ticket board on the worker's verified outcome. This tracker cannot move a ticket to its completed state, so the ticket's state is unchanged.";

/**
 * A worker's `done` on a tracker with no `complete` (A11-491, F3 of `docs/human-waits.md`): the work is finished and verified, and nothing is left for a person to decide. The worker's reason and evidence are posted on the ticket as a comment,
 * and the run ends on the worker's own `done` once the comment is posted, so the card reads Completed in the board's record. The ticket's state is not moved and its recorded move is not cleared, since the board did not complete it. A tracker
 * with no `comment` either has nothing to post to: the run ends `done` all the same, and the log says no comment was posted. A comment that throws is the caller's, as a failed completion is. A run stopped meanwhile is left as it is. Whether the run ended `done` here.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote `done`
 * @param outcome the worker's `done` outcome
 */
async function didRecordDoneWithoutCompletion(context: PoolContext, entry: Entry, outcome: DoneOutcome): Promise<boolean> {
  const key = entry.ticket.key;
  if (canComment(context)) {await commentOnce(context, entry, resultComment(outcome, NOT_COMPLETED_NOTE));}
  else {log(`${key}: this tracker can neither complete a ticket nor comment on one, so the worker's done is recorded in the board's record only, and no comment was posted`);}
  if (!isSameRun(context, entry)) return false;
  end(context, entry, outcome);
  return true;
}

/**
 * Post `text` on the run's ticket. After a try that failed, the comment may already be there (a response lost after the tracker took it): on a retry it is posted only when the ticket's comments, read in full, do not hold it, so it is never
 * posted twice. A tracker that cannot read comments, or reads only some, gets it again rather than lose it.
 * @param context the pool the run is on
 * @param entry the run whose ticket gets the comment
 * @param text the comment to post on the ticket
 */
async function commentOnce(context: CommentingContext, entry: Entry, text: string): Promise<void> {
  const { source, writeRetries } = context;
  const key = entry.ticket.key;
  if (writeRetries.has(runPlace(context, entry).name) && source.readComments !== undefined) {
    const read = await source.readComments(key);
    if (read.complete && read.comments.some(({ body }) => body === text)) return;
  }
  await postUnlessArchived(key, () => source.comment(key, text), log);
}

/**
 * The tracker's completion of the ticket with the worker's reason and evidence. After a try that failed, the ticket may already have moved (the tracker moves it first and then comments, and a response may be lost after either), and `complete`
 * leaves a finished ticket and its comment alone: so the evidence is posted as a comment here, and never lost. Null once the ticket is completed, else the tracker's note (A11-304).
 * @param context the pool the run is on
 * @param entry the run whose worker wrote `done`
 * @param outcome the worker's `done` outcome
 */
async function completeOrComment(context: CompletingContext, entry: Entry, outcome: DoneOutcome): Promise<string | null> {
  const { source, writeRetries } = context;
  const key = entry.ticket.key;
  const comment = doneComment(outcome);
  const retrying = writeRetries.has(runPlace(context, entry).name);
  const ticket = retrying && source.comment !== undefined ? await source.read(key) : null;
  if (ticket?.statusType === "completed" && source.comment !== undefined) {
    await postUnlessArchived(key, async () => source.comment?.(key, comment), log);
    return null;
  }
  return source.complete(key, comment);
}

/**
 * Whether the result write of the run `name` is waiting out the backoff after a failure worth trying again (A11-304): no call to the tracker is made before the time it names.
 * @param context the pool the run is on
 * @param name the run's place name, which keys its retries
 */
export const isWaitingToRetryWrite = (context: PoolContext, name: string): boolean => (context.writeRetries.get(name)?.nextAt ?? 0) > context.now();

/**
 * The outcome that hands a run to a person because the tracker cannot take its result, with the tracker's own words in `reason`: under the escalation list's `item` when the tracker refused the write (a permission, a secret),
 * and off the list when `item` is undefined, a write that only kept failing on the network (HEY-136). PURE.
 */
const handedBackForWrite = (reason: string, item: "access" | undefined): Outcome => ({ kind: "needs-human", reason: escalationReason(item, reason), ...(item !== undefined && { escalation: item }) });

/**
 * A write of the result of the run `entry` (the completion of its ticket, the recording of its proposed edit) threw `err`. The run's outcome is the worker's and is not rewritten for a tracker that is down: a failure on the network, a 5xx or a 429
 * ({@link isRetryableWrite}) is logged as an event of its own, the card says {@link WRITE_RETRY_NOTE}, the run stays running, and the board tries again on later ticks, after a wait that grows ({@link writeWait}). Only a request the tracker refuses
 * (anything else it answers or throws), or a write that kept failing for {@link WRITE_GIVE_UP_MS}, ends the run for a person, with the tracker's words: a refusal under the access item, and the give-up off the list, since a
 * network that stays down is no question of access. A run stopped meanwhile is left as it is.
 * @param context the pool the run is on
 * @param entry the run whose result write failed
 * @param failure the failed write: its error, how the run's end words it, and the outcome for a write that cannot succeed
 * @param failure.err the error the tracker threw
 * @param failure.reasonFor how the run's end words the failure, from the error's message
 * @param failure.handBack the outcome that hands the run to a person
 */
export function resultWriteFailed(context: PoolContext, entry: Entry, { err, reasonFor, handBack }: ResultWriteFailure): void {
  if (!isSameRun(context, entry)) return;
  const { now, writeRetries } = context;
  const { name } = runPlace(context, entry);
  const at = now();
  const failures = (writeRetries.get(name)?.failures ?? 0) + 1;
  const firstAt = writeRetries.get(name)?.firstAt ?? at;
  const attempt: WriteAttempt = { context, entry, err, reasonFor, handBack, at, failures, firstAt, name };
  if (!isRetryableWrite(err)) return refuseWrite(attempt);
  if (at - firstAt >= WRITE_GIVE_UP_MS) return giveUpWrite(attempt);
  retryWrite(attempt);
}

function refuseWrite(attempt: WriteAttempt): void {
  const { context, entry, err, reasonFor, handBack } = attempt;
  logWrite(attempt, "refused");
  const reason = reasonFor(messageOf(err));
  return end(context, entry, handBack(reason, "access"));
}

function giveUpWrite(attempt: WriteAttempt): void {
  const { context, entry, err, firstAt, reasonFor, handBack } = attempt;
  logWrite(attempt, "gave-up");
  const since = new Date(firstAt).toISOString();
  const reason = reasonFor(`${messageOf(err)}; it has failed since ${since}, more than an hour`);
  return end(context, entry, handBack(reason, undefined));
}

function retryWrite(attempt: WriteAttempt): void {
  const { context, entry, err, at, failures, firstAt, name } = attempt;
  logWrite(attempt, "retrying");
  context.writeRetries.set(name, { failures, firstAt, nextAt: at + writeWait(failures) });
  updateEach(context, runMembers(context, entry), (queue, member) => noteWorking(queue, member, { reason: WRITE_RETRY_NOTE, at, now: at }));
  log(errorLine(`${entry.ticket.key}'s result could not be recorded in the tracker (${messageOf(err)}): trying again in ${writeWait(failures) / MS_PER_SECOND} seconds, failure ${failures}`, { code: "tracker-write-failed", ticket: entry.ticket.key }));
}

function logWrite({ context, entry, err, at, failures }: WriteAttempt, step: TrackerWriteStep): void {
  update(context, (queue) => logEvent(queue, entry.ticket.key, { at, body: { kind: "tracker-write", step, failures, error: shortReason(messageOf(err)) ?? "no message" } }));
}

/**
 * Settle a review round's `done` by its pull requests as the tracker reads them (A11-173). With every one merged or closed and one merged, the ticket is completed now: the pull requests'
 * states are returned, to be recorded once the run ends. With one still open the round ends as its ordinary `reviewed` result and the ticket completes when they merge, and the run's
 * declaration goes, since the worker has said nothing remains to build. With all closed unmerged nothing was built, and a person is asked. Returns null, the run ended, when it does not
 * complete, and also when the run was stopped meanwhile.
 * @param context the pool the run is on
 * @param entry the review round's run
 * @param outcome the worker's `done` outcome
 */
async function settleReviewDone(context: PoolContext, entry: Entry, outcome: DoneOutcome): Promise<Readonly<Record<string, PullState>> | null> {
  const states = await pullStatesOf(context, entry);
  if (!isSameRun(context, entry)) return null;
  const step = settleStep(entry, states);
  if (step.do === "complete") return states;
  if (step.do === "ask") end(context, entry, { kind: "needs-human", reason: `the worker wrote done in a review round, but ${step.reason}: ${outcome.reason}` });
  else {
    end(context, entry, { kind: "reviewed", prs: entry.review ?? [] });
    update(context, (queue) => clearPartial(queue, entry.ticket.key));
  }
  return null;
}

/**
 * The pull requests' states the tracker reads for the run's ticket, by URL: none for one it cannot say.
 * @param context the pool the run is on
 * @param entry the run whose pull requests are read
 */
async function pullStatesOf(context: PoolContext, entry: Entry): Promise<Readonly<Record<string, PullState>>> {
  const pulled = await context.source.pullStates?.([entry.ticket.key]);
  return pulled?.get(entry.ticket.key) ?? {};
}

/**
 * The outcome that hands a run whose proposed edit could not be recorded to a person: a worker's own stop keeps the item it named (its reason already starts with that item's label), and any other outcome is the tracker's, as {@link handedBackForWrite} words it. PURE.
 * @param outcome the outcome whose proposed edit could not be recorded
 */
export function handBackOfEdit(outcome: EditOutcome): typeof handedBackForWrite {
  if (outcome.kind !== "needs-human") return handedBackForWrite;
  return (reason) => ({ kind: "needs-human", reason, ...(outcome.escalation !== undefined && { escalation: outcome.escalation }), ...(outcome.holdsMerge !== undefined && { holdsMerge: outcome.holdsMerge }) });
}

/**
 * Why the board does not complete a ticket on its worker's `done`, or null when it may (A11-91): not a planning run, not a review round of a plan step with steps after it (A11-173), and no open sub-issues. A review round's `done` is judged by its pull requests ({@link settleReviewDone}).
 * @param context the pool the run is on
 * @param entry the run whose worker wrote `done`
 */
function doneRefusal(context: PoolContext, entry: Entry): string | null {
  if (isPlanning(context, entry)) return `the worker wrote done in a planning run, which completes no ticket`;
  const unfinished = entry.review === undefined ? null : unfinishedStepOf(entry.partial ?? "");
  if (unfinished !== null) return `the worker wrote done in a review round of ${unfinished}`;
  const children = entry.ticket.children ?? [];
  return children.length === 0 ? null : `${entry.ticket.key} has open sub-issues (${children.join(", ")}), which complete it, not its own done`;
}

/** The plan step the `partial` declaration leaves work after, worded for a refusal, or null when it leaves none: a numbered step before the last, or a repeating one, which no pass ends (HEY-140). PURE. */
function unfinishedStepOf(partial: string): string | null {
  const repeating = repeatingStepOf(partial);
  if (repeating !== null) return `repeating step ${repeating.step}, which no pass ends`;
  const named = stepNamed(partial);
  return named === null || named.step >= named.of ? null : `step ${named.step} of ${named.of}, which leaves the steps after it to do`;
}
