// @ts-check
/** The tracker's view of the queue: refreshing what it says, completing merged tickets, and retargeting stacked pull requests. */

import { attemptAsync } from "../../lib/attempt.ts";
import type { RetargetRequest } from "../../plugins/contracts/code-host/pull-writes.types.ts";
import { noteAfterMerge } from "../after-merge/list-comment.ts";
import { syncAfterMergeChecks } from "../after-merge/sweep.ts";
import { syncBoardFiling } from "../board-filing/sweep.ts";
import { syncBoardSignals } from "../board-signals/sweep.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, writeOnTicket } from "../missing-tickets/post.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { resumeTicketWaits } from "../pool/standoff/pool-cap.ts";
import { isFollowNote } from "../pool-base-merge/pool-follow-below.ts";
import { findStacks, sayUnplaced } from "../pool-base-merge/pool-found-stack.ts";
import { stackedBranchesOf } from "../pool-base-merge/pool-restack-members.ts";
import { canMoveBase } from "../pool-base-merge/pool-stack-base.ts";
import { queueSteps } from "../pool-base-merge/pool-step-stack.ts";
import { joinRunning } from "../pool-settle/pool-reads.ts";
import { restoreStranded } from "../pool-settle/pool-settle.ts";
import { isHeadsToRead, readHeads, undoEarlyCompletion } from "../pool-start/pool-start.ts";
import { readBlockersRecorded } from "../pool-start/pool-start-reads.ts";
import { readPlanSteps } from "../pool-ticket-text/pool-plan-steps.ts";
import { followTicketTexts } from "../pool-ticket-text/pool-ticket-text.ts";
import { learnFromBlockers } from "../pool-ticket-text/pool-ticket-text/blocker-learning.ts";
import { startStackConflictRound } from "../pool-watch/feedback-rounds.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { earlyCompletions } from "../queue/queue-next-step.ts";
import { releaseMergedSteps } from "../queue/queue-step-release.ts";
import { completableRuns, recordPullStates, recordRetargets, recordTrackerStates, unsettledKeys, withoutForgotten } from "../queue/queue-transitions.ts";
import { recordClosedByBoard } from "../queue-store/queue.ts";
import { syncReliabilityWatches } from "../reliability/sweep.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { isStackMergeNote } from "../stacked-pulls/stack-merge.ts";
import { isRestackNote, isRestackProblemNote } from "../stacked-pulls/stack-restack.ts";
import { beginTrackerPass } from "../tracker-changes/changed-tickets.ts";
import type { TrackerPass } from "../tracker-changes/changed-tickets.types.ts";
import { adoptNamedBlockers, adoptNamingPulls, releaseMergedBlockers } from "./pool-blocker-cleared.ts";
import { recordClosedWork } from "./pool-closed-work.ts";
import { readPullDeclarations, recordOverdueDeclarations } from "./pool-pull-declarations.ts";
import type { BaseSweepRequest, CompleteFunction, CompletionWrite, DecidedNotes, DecisionRecording, NoteDecisionRequest, Notes, NotesRecording, RestackPass, RestackSayer, StackFacts, StateTypesFunction, SweepNotes } from "./pool-tracker.types.ts";
import { sweepFollows, sweepRestacks } from "./restack-notes.ts";
import { sweepStackMerges } from "./stack-merge-notes.ts";
export { rebaseStacked } from "./stacked-branch-merge.ts";


/**
 * Ask the tracker where each finished run's ticket and pull requests stand, so a run whose pull requests merged reads as completed, except a partial run whose ticket the tracker's integration completed, which is put back (A11-178) once the merged bodies are read, since a merged `Closes` or `Partial:` decides over the outcome's `partial`
 * (A11-181), and which tickets block each queued run, so a relation changed in the tracker and a blocker finished outside the queue both count. A refused read
 * changes nothing. A ticket's state and text are read again only when the tracker says it changed (HEY-288, {@link beginTrackerPass}). First of all, a merged run whose declaration is overdue is recorded, so a read that hangs cannot keep it from a person (HEY-408).
 * @param context the pool's context
 */
export async function refreshTracker(context: PoolContext): Promise<void> {
  recordOverdueDeclarations(context);
  const pass = await readTrackerState(context);
  if (isBoardStopping()) return;
  await advanceQueue(context);
  if (isBoardStopping()) return;
  await settleAndHeads(context, pass);
  if (isBoardStopping()) return;
  await syncChecks(context);
}

/**
 * The tracker's reads at the start of a refresh. A refused or hung read of the queued runs' blockers is recorded on the runs it was for and said in the log (A11-364), and the next refresh asks again. A run the planner marked as waiting on another ticket starts again once that ticket's pull request merged (A11-343). What each merged pull request's body declares decides over the outcome's `partial`, so it is read before anything acts on the merge (A11-181).
 * @param context the pool's context
 */
async function readTrackerState(context: PoolContext): Promise<TrackerPass> {
  const { store } = context;
  await readBlockersRecorded(context, store.get().entries.filter((entry) => entry.phase === "queued").map((entry) => entry.ticket.key));
  const pass = await beginTrackerPass(context);
  const keys = unsettledKeys(store.get());
  if (keys.length > 0) await attemptAsync(() => askTracker(context, keys, pass.states));
  await resumeTicketWaits(context);
  await readPullDeclarations(context);
  return pass;
}

/**
 * The queue's steps of a refresh, in order. A ticket the tracker's integration completed on a partial merge is put back first, so the same sweep queues the next step (A11-178). A parked needs-human run whose pull requests merged lets go of its workspace, which the next-step and plan-count sweeps require (A11-258). A pull request closed without merging is listed, kept and posted on its ticket ahead of the next steps, since the next pass of a repeating step replaces the run that holds it (A11-249, HEY-301). What each queued run's blockers' merged pull requests found reaches its planner, and a change in a ticket's description reaches its stamped plan or its live worker (A11-167).
 * @param context the pool's context
 */
async function advanceQueue(context: PoolContext): Promise<void> {
  for (const entry of earlyCompletions(context.store.get())) await undoEarlyCompletion(context, entry);
  await releaseMergedBlockers(context);
  update(context, (queue) => releaseMergedSteps(queue, context.now()));
  await readPlanSteps(context);
  await recordClosedWork(context);
  await queueSteps(context);
  await completeMerged(context);
  await noteAfterMerge(context);
  await learnFromBlockers(context);
}

/**
 * The last reads of a refresh. The tickets' texts and priorities are followed, a stranded run is restored, and the heads of the queued runs' stacked blockers are read. The restore comes last of the reads, so a restore the tracker is slow to answer delays none of them, and the heads come after the tracker's own reads, since a git read per branch must not delay them.
 * @param context the pool's context
 * @param pass the refresh's reads of the tickets, which end once the texts are followed
 */
async function settleAndHeads(context: PoolContext, pass: TrackerPass): Promise<void> {
  const followed = await attemptAsync(() => followTicketTexts(context, pass.texts));
  if (!followed.ok) log(`the tickets' texts and priorities could not be followed, and are asked for again at the next refresh: ${messageOf(followed.error)}`);
  pass.finish();
  await restoreStranded(context);
  const queued = context.store.get().entries.filter((entry) => entry.phase === "queued").map((entry) => entry.ticket.key);
  if (isHeadsToRead(context, queued)) await readHeads(context, queued);
}

/**
 * The After-merge lines become checks of their own, which outlive their runs, and each close is posted on its ticket (A11-277). The board-reliability tickets are each watched on the figure it names and reopened once when it does not hold (A11-366). Last, the board's signals for `needs_attention` (A11-533), and the tickets filed for them (A11-554). A close waiting to be posted delays none of the reads above.
 * @param context the pool's context
 */
async function syncChecks(context: PoolContext): Promise<void> {
  for (const step of untilStop([syncAfterMergeChecks, syncReliabilityWatches, syncBoardSignals, syncBoardFiling])) await step(context);
}

/**
 * The tracker's states of the unsettled runs `keys` are recorded as read. The pull requests a needs-human run waits on are adopted before the record, which tells them apart from context by having been read open (A11-258).
 * @param context the pool's context
 * @param keys the tickets to ask about
 * @param stateTypes reads the tickets' states, none when the tracker cannot give them
 */
async function askTracker(context: PoolContext, keys: readonly string[], stateTypes: TrackerPass["states"]): Promise<void> {
  const asked = context.store.get();
  if (stateTypes !== undefined) recordStates(context, withoutForgotten(await stateTypes(keys), asked, context.store.get()));
  if (context.source.pullStates !== undefined) await recordPulls(context, await context.source.pullStates(keys));
}

function recordStates(context: PoolContext, states: Parameters<typeof recordTrackerStates>[1]): void {
  update(context, (queue) => recordTrackerStates(queue, states));
}

async function recordPulls(context: PoolContext, pulls: Parameters<typeof recordPullStates>[1]): Promise<void> {
  adoptNamedBlockers(context, pulls);
  update(context, (queue) => recordPullStates(queue, pulls, context.now()));
  await adoptNamingPulls(context);
}

/**
 * Complete the ticket of each run whose pull requests merged while the ticket is still open, and whose body did not complete it (A11-92): the body may
 * have named the ticket with the non-closing keyword, or been wrong, so the board does not wait for the tracker to do it. The tracker is asked again for
 * those tickets first, so one it finished or canceled is left alone. A refusal is logged, and tried again at the next refresh.
 * @param context the pool's context
 */
async function completeMerged(context: PoolContext): Promise<void> {
  const { complete, stateTypes } = context.source;
  if (complete === undefined || stateTypes === undefined) return;
  const due = completableRuns(context.store.get());
  if (due.length === 0) return;
  const asked = await attemptAsync(() => readMergedStates(context, stateTypes, due.map((entry) => entry.ticket.key)));
  if (!asked.ok) return logMergedStatesRefused(asked.error);
  for (const entry of completableRuns(context.store.get())) await completeOneTicket(context, entry, complete);
}

function logMergedStatesRefused(error: unknown): void {
  log(`the tracker could not say where the merged tickets stand: ${messageOf(error)}`);
}

async function readMergedStates(context: PoolContext, stateTypes: StateTypesFunction, keys: readonly string[]): Promise<void> {
  recordStates(context, await stateTypes(keys));
}

async function completeOneTicket(context: PoolContext, entry: Entry, complete: CompleteFunction): Promise<void> {
  const { ticket } = entry;
  const merged = pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] === "merged");
  const comment = entry.declared?.kind === "closes" ? `${merged.join(", ")} merged and its body completes ${ticket.key}, which the tracker had not yet done, so the ticket board completed it.`
    : `${merged.join(", ")} merged without closing ${ticket.key}, so the ticket board completed it.`;
  const completed = await attemptAsync(() => writeCompletion({ context, key: ticket.key, complete, comment }));
  if (!completed.ok) log(errorLine(`${ticket.key}: the merged pull request could not complete its ticket: ${messageOf(completed.error)}`, { code: "tracker-write-failed", ticket: ticket.key }));
}

async function writeCompletion({ context, key, complete, comment }: CompletionWrite): Promise<void> {
  const written = await writeOnTicket(boardGuard(context.settings.stateDir, context.now), key, () => complete(key, comment));
  if (written === GONE) return;
  update(context, (queue) => recordClosedByBoard(queue, key));
  if (written.answer !== null) log(written.answer);
}

/**
 * The stacked pull requests on the queue that need something said, asked on the server's own sweep (every `FEEDBACK_MS`), as `releaseReviewers` is (A11-106, A11-238). It is the one writer of a finished run's per-URL notes (`retargets`), so what it
 * records is one map: the stale bases first (`stack/stack-retarget.ts`: a stacked pull request whose base merged is moved to the default branch, over a finished run stacked on a blocker's branch, and only its open pull requests whose base is one of those
 * branches), then the stack merge of every other open pull request ({@link sweepStackMerges}). The default branch of each repository is read once per sweep. The note is recorded when it changes.
 * @param context the pool's context
 */
export function retargetStacked(context: PoolContext): Promise<void> {
  return joinRunning(RETARGETING, context, () => retargetEach(context));
}

const RETARGETING = new WeakMap<object, Promise<void>>();

/**
 * One pass of {@link retargetStacked}: every run on the queue, in turn.
 * @param context the pool's context
 */
async function retargetEach(context: PoolContext): Promise<void> {
  const defaults = new Map<string, string>();
  const sayCannotRestack = cannotRestackSayer();
  for (const listed of untilStop(context.store.get().entries)) await retargetEntry(context, listed, { defaults, sayCannotRestack });
}

/**
 * The log line that says, once for a pass, that the code host cannot restack a stacked pull request.
 * @returns the function that says it, which says it once only
 */
function cannotRestackSayer(): RestackSayer {
  let isSaid = false;
  return () => {
    if (!isSaid) log("the code host cannot update a branch or read a stack, so a stacked pull request is not brought up to date after the one below it merged");
    isSaid = true;
  };
}

/**
 * One run's share of a pass. Only a finished run is asked, or a step stacked on the open step before it (`canMoveBase`): the board shows its note on a finished run alone, and a run that is not finished is not written to here. Only a run stacked on a blocker's branch, or found on another run's branch (HEY-44), has a base the board moves; any other pull request's base is the worker's own, and is left as it is.
 * The sweep of the bases waited on GitHub without holding the loop (A11-282), and a person's Respond, Retry or Remove may have landed meanwhile: what follows is decided on the run as it is now, and not on a run that is no longer finished.
 * The sweep of the bases keeps the note of a pull request it cannot read, so it is handed only the notes it wrote: one the stack merge, the restack or the follow wrote is theirs to keep or clear.
 * @param context the pool's context
 * @param listed the run as the pass listed it
 * @param pass the state the pass shares
 * @param pass.defaults the default branch of each repository, read once per pass
 * @param pass.sayCannotRestack says once that the code host cannot restack
 */
async function retargetEntry(context: PoolContext, listed: Entry, pass: RestackPass): Promise<void> {
  if (!canMoveBase(listed)) return;
  const urls = openPulls(listed).map(({ url }) => url);
  if (urls.length === 0) return;
  const found = await findStacks(context, listed);
  sayUnplaced(context, listed.ticket.key, found.unplaced);
  const bases = await sweepBases(context, listed, { urls, members: found.members, defaults: pass.defaults });
  const entry = context.store.get().entries.find((each) => each.ticket.key === listed.ticket.key) ?? listed;
  if (entry.phase !== "finished") return;
  await decideAndRecord(context, entry, { urls, found: found.members, bases, previous: listed.retargets ?? {}, sayCannotRestack: pass.sayCannotRestack });
}

/**
 * The bases of a run's stacked pull requests, swept by the code host. The sweep keeps the note of a pull request it cannot read, so it is handed only the notes it wrote: one the stack merge, the restack or the follow wrote is theirs to keep or clear.
 * @param context the pool's context
 * @param listed the run as the pass listed it
 * @param where the pull requests and the stacks found for the run
 * @param where.urls the run's open pull requests
 * @param where.members the stack members found for the run
 * @param where.defaults the default branch of each repository, read once per pass
 */
async function sweepBases(context: PoolContext, listed: Entry, { urls, members, defaults }: BaseSweepRequest): Promise<Notes> {
  const stacked = stackedBranchesOf(listed, members);
  const previous = listed.retargets ?? {};
  const baseNotesBefore = Object.fromEntries(Object.entries(previous).filter(([, note]) => !isStackMergeNote(note) && !isRestackNote(note) && !isFollowNote(note)));
  return stacked.size === 0 ? {} : await sweptBases(context, { urls, previous: baseNotesBefore, stacked, defaults, log });
}

/** The code host's sweep of the bases `request` names, with each pull request it could or could not read told to the rule of repeated reads of `context` (HEY-448). */
async function sweptBases(context: PoolContext, request: Omit<RetargetRequest, "onUnread">): Promise<Notes> {
  const unread = new Set<string>();
  const onUnread = (url: string, why: string): void => {
    unread.add(url);
    readMissed(context, { key: `base ${url}`, service: "github", words: `${url}: its base could not be checked, so the next sweep asks again (${why})`, undone: "the bases of stacked pull requests are not moved" });
  };
  const notes = await context.codeHost.sweepRetargets({ ...request, onUnread });
  for (const url of request.urls) if (!unread.has(url)) readAnswered(context, `base ${url}`);
  return notes;
}

/**
 * The notes of a finished run decided and recorded, and the conflict round its feedback starts. The sweeps wait on GitHub without holding the loop (A11-282), and a person's Respond, Retry or Remove may have landed meanwhile, so `entry` is the run as it is now.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the sweeps' inputs and the notes recorded before
 * @param where.urls the run's open pull requests
 * @param where.found the stack members found for the run
 * @param where.bases the notes the base sweep decided
 * @param where.previous the notes recorded before
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
async function decideAndRecord(context: PoolContext, entry: Entry, { urls, found, bases, previous, sayCannotRestack }: DecisionRecording): Promise<void> {
  const decision = await decideNotes(context, entry, { urls, found, bases, sayCannotRestack });
  recordNotes(context, entry, { notes: decision.notes, previous });
  if (decision.feedback.length > 0) startStackConflictRound(context, entry.ticket.key, { feedback: decision.feedback.join("\n"), on: decision.conflicts });
}

/**
 * The notes a run's pull requests show, after the sweeps of their restacks, follows and stack merges, in that order. Each sweep leaves out what the one before it decided, and the round a conflict starts is the one those sweeps found.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the sweeps' inputs
 * @param where.urls the run's open pull requests
 * @param where.found the stack members found for the run
 * @param where.bases the notes the base sweep decided
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
async function decideNotes(context: PoolContext, entry: Entry, { urls, found, bases, sayCannotRestack }: NoteDecisionRequest): Promise<DecidedNotes> {
  const facts: StackFacts = new Map();
  const restacks = await sweepRestacks(context, entry, { urls, bases, facts, found, sayCannotRestack });
  const decided = new Set([...Object.keys(bases), ...restacks.moved]);
  const follows = await sweepFollows(context, entry, { urls, members: found, skip: decided, facts });
  const merges = await sweepStackMerges(context, entry, { urls, skip: new Set([...decided, ...follows.moved]), facts });
  return {
    notes: noteOf(urls, { bases, restacks: restacks.notes, follows: follows.notes, merges }),
    feedback: [...restacks.feedback, ...follows.feedback],
    conflicts: { ...restacks.conflicts, ...follows.conflicts },
  };
}

/**
 * Records the notes a run's pull requests show, when they changed from `previous`.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the notes and the notes recorded before
 * @param where.notes the notes now
 * @param where.previous the notes recorded before
 */
function recordNotes(context: PoolContext, entry: Entry, { notes, previous }: NotesRecording): void {
  const next = Object.keys(notes).length === 0 ? undefined : notes;
  if (JSON.stringify(next ?? {}) !== JSON.stringify(previous)) update(context, (queue) => recordRetargets(queue, entry.ticket.key, next));
}

/** The one note each of `urls` shows, in the order of what it needs first: its base (`bases`), a restack that conflicts or was refused (`restacks`), a follow that did (`follows`), its stack merge (`merges`), then that it was restacked. PURE.
 * @param urls the run's open pull requests
 * @param where the notes each sweep decided
 * @param where.bases the notes of the base sweep
 * @param where.restacks the notes of the restack sweep
 * @param where.follows the notes of the follow sweep
 * @param where.merges the notes of the stack merge sweep
 */
function noteOf(urls: readonly string[], { bases, restacks, follows, merges }: SweepNotes): Record<string, string> {
  const notes: Record<string, string> = { ...bases };
  for (const url of urls) {
    const note = noteFor(url, { bases, restacks, follows, merges });
    if (note !== undefined) notes[url] = note;
  }
  return notes;
}

function noteFor(url: string, { bases, restacks, follows, merges }: SweepNotes): string | undefined {
  const restack = restacks[url];
  return bases[url] ?? (restack !== undefined && isRestackProblemNote(restack) ? restack : undefined) ?? follows[url] ?? merges[url] ?? restack;
}
