// @ts-check
/** The tracker's view of the queue: refreshing what it says, completing merged tickets, and retargeting stacked pull requests. */

import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, writeOnTicket } from "../missing-tickets/post.ts";
import { joinRunning } from "../pool-settle/pool-reads.ts";
import { headsToRead, readHeads, undoEarlyCompletion } from "../pool-start/pool-start.ts";
import { readBlockersRecorded } from "../pool-start/pool-start-reads.ts";
import { completableRuns, recordPullStates, recordRetargets, recordTrackerStates, unsettledKeys } from "../queue/queue-transitions.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { type ConflictOn } from "../queue/queue-conflict-rounds.ts";
import { earlyCompletions } from "../queue/queue-next-step.ts";
import { queueSteps } from "../pool-base-merge/pool-step-stack.ts";
import { mayMoveBase } from "../pool-base-merge/pool-stack-base.ts";
import { noteAfterMerge } from "../after-merge/list-comment.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { restoreStranded } from "../pool-settle/pool-settle.ts";
import { resumeTicketWaits } from "../pool/standoff/pool-cap.ts";
import { startStackConflictRound } from "../pool-watch/pool-watch.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import { recordClosedByBoard } from "../queue-store/queue.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host.ts";
import { followTicketTexts, learnFromBlockers } from "../pool-ticket-text/pool-ticket-text.ts";
import { readPlanSteps } from "../pool-ticket-text/pool-plan-steps.ts";
import { readPullDeclarations, recordOverdueDeclarations } from "./pool-pull-declarations.ts";
import { adoptNamedBlockers, adoptNamingPulls, releaseMergedBlockers } from "./pool-blocker-cleared.ts";
export { rebaseStacked } from "./stacked-branch-merge.ts";
import { recordClosedWork } from "./pool-closed-work.ts";
import { isFollowNote } from "../pool-base-merge/pool-follow-below.ts";
import { findStacks, sayUnplaced, type FoundMember } from "../pool-base-merge/pool-found-stack.ts";
import { stackedBranchesOf } from "../pool-base-merge/pool-restack-members.ts";
import { isRestackNote, isRestackProblemNote } from "../stacked-pulls/stack-restack.ts";
import { isStackMergeNote } from "../stacked-pulls/stack-merge.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { syncAfterMergeChecks } from "../after-merge/sweep.ts";
import { syncReliabilityWatches } from "../reliability/sweep.ts";
import { syncBoardSignals } from "../board-signals/sweep.ts";
import { syncBoardFiling } from "../board-filing/sweep.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { sweepFollows, sweepRestacks } from "./restack-notes.ts";
import { sweepStackMerges } from "./stack-merge-notes.ts";
import { beginTrackerPass, type TrackerPass } from "../tracker-changes/changed-tickets.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";

type CompleteFn = NonNullable<PoolContext["source"]["complete"]>;
type StateTypesFn = NonNullable<PoolContext["source"]["stateTypes"]>;
type Notes = Readonly<Record<string, string>>;

/**
 * Ask the tracker where each finished run's ticket and pull requests stand, so a run whose pull requests merged reads as completed, except a partial run whose ticket the tracker's integration completed, which is put back (A11-178) once the merged bodies are read, since a merged `Closes` or `Partial:` decides over the outcome's `partial`
 * (A11-181), and which tickets block each queued run, so a relation changed in the tracker and a blocker finished outside the queue both count. A refused read
 * changes nothing. A ticket's state and text are read again only when the tracker says it changed (HEY-288, {@link beginTrackerPass}). First of all, a merged run whose declaration is overdue is recorded, so a read that hangs cannot keep it from a person (HEY-408).
 * @param ctx the pool's context
 */
export async function refreshTracker(ctx: PoolContext): Promise<void> {
  recordOverdueDeclarations(ctx);
  const pass = await readTrackerState(ctx);
  if (isBoardStopping()) return;
  await advanceQueue(ctx);
  if (isBoardStopping()) return;
  await settleAndHeads(ctx, pass);
  if (isBoardStopping()) return;
  await syncChecks(ctx);
}

/**
 * The tracker's reads at the start of a refresh. A refused or hung read of the queued runs' blockers is recorded on the runs it was for and said in the log (A11-364), and the next refresh asks again. A run the planner marked as waiting on another ticket starts again once that ticket's pull request merged (A11-343). What each merged pull request's body declares decides over the outcome's `partial`, so it is read before anything acts on the merge (A11-181).
 * @param ctx the pool's context
 */
async function readTrackerState(ctx: PoolContext): Promise<TrackerPass> {
  const { store } = ctx;
  await readBlockersRecorded(ctx, store.get().entries.filter((entry) => entry.phase === "queued").map((entry) => entry.ticket.key));
  const pass = await beginTrackerPass(ctx);
  const keys = unsettledKeys(store.get());
  if (keys.length > 0) await attemptAsync(() => askTracker(ctx, keys, pass.states));
  await resumeTicketWaits(ctx);
  await readPullDeclarations(ctx);
  return pass;
}

/**
 * The queue's steps of a refresh, in order. A ticket the tracker's integration completed on a partial merge is put back first, so the same sweep queues the next step (A11-178). A parked needs-human run whose pull requests merged lets go of its workspace, which the next-step and plan-count sweeps require (A11-258). A pull request closed without merging is listed, kept and posted on its ticket ahead of the next steps, since the next pass of a repeating step replaces the run that holds it (A11-249, HEY-301). What each queued run's blockers' merged pull requests found reaches its planner, and a change in a ticket's description reaches its stamped plan or its live worker (A11-167).
 * @param ctx the pool's context
 */
async function advanceQueue(ctx: PoolContext): Promise<void> {
  for (const entry of earlyCompletions(ctx.store.get())) await undoEarlyCompletion(ctx, entry);
  await releaseMergedBlockers(ctx);
  await readPlanSteps(ctx);
  await recordClosedWork(ctx);
  await queueSteps(ctx);
  await completeMerged(ctx);
  await noteAfterMerge(ctx);
  await learnFromBlockers(ctx);
}

/**
 * The last reads of a refresh. The tickets' texts and priorities are followed, a stranded run is restored, and the heads of the queued runs' stacked blockers are read. The restore comes last of the reads, so a restore the tracker is slow to answer delays none of them, and the heads come after the tracker's own reads, since a git read per branch must not delay them.
 * @param ctx the pool's context
 * @param pass the refresh's reads of the tickets, which end once the texts are followed
 */
async function settleAndHeads(ctx: PoolContext, pass: TrackerPass): Promise<void> {
  const followed = await attemptAsync(() => followTicketTexts(ctx, pass.texts));
  if (!followed.ok) log(`the tickets' texts and priorities could not be followed, and are asked for again at the next refresh: ${messageOf(followed.error)}`);
  pass.finish();
  await restoreStranded(ctx);
  const queued = ctx.store.get().entries.filter((entry) => entry.phase === "queued").map((entry) => entry.ticket.key);
  if (headsToRead(ctx, queued)) await readHeads(ctx, queued);
}

/**
 * The After-merge lines become checks of their own, which outlive their runs, and each close is posted on its ticket (A11-277). The board-reliability tickets are each watched on the figure it names and reopened once when it does not hold (A11-366). Last, the board's signals for `needs_attention` (A11-533), and the tickets filed for them (A11-554). A close waiting to be posted delays none of the reads above.
 * @param ctx the pool's context
 */
async function syncChecks(ctx: PoolContext): Promise<void> {
  for (const step of untilStop([syncAfterMergeChecks, syncReliabilityWatches, syncBoardSignals, syncBoardFiling])) await step(ctx);
}

/**
 * The tracker's states of the unsettled runs `keys` are recorded as read. The pull requests a needs-human run waits on are adopted before the record, which tells them apart from context by having been read open (A11-258).
 * @param ctx the pool's context
 * @param keys the tickets to ask about
 * @param stateTypes reads the tickets' states, none when the tracker cannot give them
 */
async function askTracker(ctx: PoolContext, keys: readonly string[], stateTypes: TrackerPass["states"]): Promise<void> {
  if (stateTypes !== undefined) recordStates(ctx, await stateTypes(keys));
  if (ctx.source.pullStates !== undefined) await recordPulls(ctx, await ctx.source.pullStates(keys));
}

function recordStates(ctx: PoolContext, states: Parameters<typeof recordTrackerStates>[1]): void {
  update(ctx, (queue) => recordTrackerStates(queue, states));
}

async function recordPulls(ctx: PoolContext, pulls: Parameters<typeof recordPullStates>[1]): Promise<void> {
  adoptNamedBlockers(ctx, pulls);
  update(ctx, (queue) => recordPullStates(queue, pulls, ctx.now()));
  await adoptNamingPulls(ctx);
}

/**
 * Complete the ticket of each run whose pull requests merged while the ticket is still open, and whose body did not complete it (A11-92): the body may
 * have named the ticket with the non-closing keyword, or been wrong, so the board does not wait for the tracker to do it. The tracker is asked again for
 * those tickets first, so one it finished or canceled is left alone. A refusal is logged, and tried again at the next refresh.
 * @param ctx the pool's context
 */
async function completeMerged(ctx: PoolContext): Promise<void> {
  const { complete, stateTypes } = ctx.source;
  if (complete === undefined || stateTypes === undefined) return;
  const due = completableRuns(ctx.store.get());
  if (due.length === 0) return;
  const asked = await attemptAsync(() => readMergedStates(ctx, stateTypes, due.map((entry) => entry.ticket.key)));
  if (!asked.ok) return logMergedStatesRefused(asked.error);
  for (const entry of completableRuns(ctx.store.get())) await completeOneTicket(ctx, entry, complete);
}

function logMergedStatesRefused(error: unknown): void {
  log(`the tracker could not say where the merged tickets stand: ${messageOf(error)}`);
}

async function readMergedStates(ctx: PoolContext, stateTypes: StateTypesFn, keys: readonly string[]): Promise<void> {
  recordStates(ctx, await stateTypes(keys));
}

async function completeOneTicket(ctx: PoolContext, entry: Entry, complete: CompleteFn): Promise<void> {
  const { ticket } = entry;
  const merged = pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] === "merged");
  const comment = entry.declared?.kind === "closes" ? `${merged.join(", ")} merged and its body completes ${ticket.key}, which the tracker had not yet done, so the ticket board completed it.`
    : `${merged.join(", ")} merged without closing ${ticket.key}, so the ticket board completed it.`;
  const completed = await attemptAsync(() => writeCompletion({ ctx, key: ticket.key, complete, comment }));
  if (!completed.ok) log(errorLine(`${ticket.key}: the merged pull request could not complete its ticket: ${messageOf(completed.error)}`, { code: "tracker-write-failed", ticket: ticket.key }));
}

async function writeCompletion({ ctx, key, complete, comment }: { ctx: PoolContext; key: string; complete: CompleteFn; comment: string }): Promise<void> {
  const written = await writeOnTicket(boardGuard(ctx.settings.stateDir, ctx.now), key, () => complete(key, comment));
  if (written === GONE) return;
  update(ctx, (queue) => recordClosedByBoard(queue, key));
  if (written.answer !== null) log(written.answer);
}

/**
 * The stacked pull requests on the queue that need something said, asked on the server's own sweep (every `FEEDBACK_MS`), as `releaseReviewers` is (A11-106, A11-238). It is the one writer of a finished run's per-URL notes (`retargets`), so what it
 * records is one map: the stale bases first (`stack/stack-retarget.ts`: a stacked pull request whose base merged is moved to the default branch, over a finished run stacked on a blocker's branch, and only its open pull requests whose base is one of those
 * branches), then the stack merge of every other open pull request ({@link sweepStackMerges}). The default branch of each repository is read once per sweep. The note is recorded when it changes.
 * @param ctx the pool's context
 */
export function retargetStacked(ctx: PoolContext): Promise<void> {
  return joinRunning(RETARGETING, ctx, () => retargetEach(ctx));
}

const RETARGETING = new WeakMap<object, Promise<void>>();

/**
 * One pass of {@link retargetStacked}: every run on the queue, in turn.
 * @param ctx the pool's context
 */
async function retargetEach(ctx: PoolContext): Promise<void> {
  const defaults = new Map<string, string>();
  const sayCannotRestack = cannotRestackSayer();
  for (const listed of untilStop(ctx.store.get().entries)) await retargetEntry(ctx, listed, { defaults, sayCannotRestack });
}

/**
 * The log line that says, once for a pass, that the code host cannot restack a stacked pull request.
 * @returns the function that says it, which says it once only
 */
function cannotRestackSayer(): () => void {
  let said = false;
  return () => {
    if (!said) log("the code host cannot update a branch or read a stack, so a stacked pull request is not brought up to date after the one below it merged");
    said = true;
  };
}

/**
 * One run's share of a pass. Only a finished run is asked, or a step stacked on the open step before it (`mayMoveBase`): the board shows its note on a finished run alone, and a run that is not finished is not written to here. Only a run stacked on a blocker's branch, or found on another run's branch (HEY-44), has a base the board moves; any other pull request's base is the worker's own, and is left as it is.
 * The sweep of the bases waited on GitHub without holding the loop (A11-282), and a person's Respond, Retry or Remove may have landed meanwhile: what follows is decided on the run as it is now, and not on a run that is no longer finished.
 * The sweep of the bases keeps the note of a pull request it cannot read, so it is handed only the notes it wrote: one the stack merge, the restack or the follow wrote is theirs to keep or clear.
 * @param ctx the pool's context
 * @param listed the run as the pass listed it
 * @param pass the state the pass shares
 * @param pass.defaults the default branch of each repository, read once per pass
 * @param pass.sayCannotRestack says once that the code host cannot restack
 */
async function retargetEntry(ctx: PoolContext, listed: Entry, pass: { defaults: Map<string, string>; sayCannotRestack: () => void }): Promise<void> {
  if (!mayMoveBase(listed)) return;
  const urls = openPulls(listed).map(({ url }) => url);
  if (urls.length === 0) return;
  const found = await findStacks(ctx, listed);
  sayUnplaced(ctx, listed.ticket.key, found.unplaced);
  const bases = await sweepBases(ctx, listed, { urls, members: found.members, defaults: pass.defaults });
  const entry = ctx.store.get().entries.find((each) => each.ticket.key === listed.ticket.key) ?? listed;
  if (entry.phase !== "finished") return;
  await decideAndRecord(ctx, entry, { urls, found: found.members, bases, previous: listed.retargets ?? {}, sayCannotRestack: pass.sayCannotRestack });
}

/**
 * The bases of a run's stacked pull requests, swept by the code host. The sweep keeps the note of a pull request it cannot read, so it is handed only the notes it wrote: one the stack merge, the restack or the follow wrote is theirs to keep or clear.
 * @param ctx the pool's context
 * @param listed the run as the pass listed it
 * @param where the pull requests and the stacks found for the run
 * @param where.urls the run's open pull requests
 * @param where.members the stack members found for the run
 * @param where.defaults the default branch of each repository, read once per pass
 */
async function sweepBases(ctx: PoolContext, listed: Entry, { urls, members, defaults }: { urls: readonly string[]; members: readonly FoundMember[]; defaults: Map<string, string> }): Promise<Notes> {
  const stacked = stackedBranchesOf(listed, members);
  const previous = listed.retargets ?? {};
  const baseNotesBefore = Object.fromEntries(Object.entries(previous).filter(([, note]) => !isStackMergeNote(note) && !isRestackNote(note) && !isFollowNote(note)));
  return stacked.size === 0 ? {} : await ctx.codeHost.sweepRetargets({ urls, previous: baseNotesBefore, stacked, defaults, log });
}

/**
 * The notes of a finished run decided and recorded, and the conflict round its feedback starts. The sweeps wait on GitHub without holding the loop (A11-282), and a person's Respond, Retry or Remove may have landed meanwhile, so `entry` is the run as it is now.
 * @param ctx the pool's context
 * @param entry the finished run
 * @param where the sweeps' inputs and the notes recorded before
 * @param where.urls the run's open pull requests
 * @param where.found the stack members found for the run
 * @param where.bases the notes the base sweep decided
 * @param where.previous the notes recorded before
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
async function decideAndRecord(ctx: PoolContext, entry: Entry, { urls, found, bases, previous, sayCannotRestack }: { urls: readonly string[]; found: readonly FoundMember[]; bases: Notes; previous: Notes; sayCannotRestack: () => void }): Promise<void> {
  const decision = await decideNotes(ctx, entry, { urls, found, bases, sayCannotRestack });
  recordNotes(ctx, entry, { notes: decision.notes, previous });
  if (decision.feedback.length > 0) startStackConflictRound(ctx, entry.ticket.key, { feedback: decision.feedback.join("\n"), on: decision.conflicts });
}

/**
 * The notes a run's pull requests show, after the sweeps of their restacks, follows and stack merges, in that order. Each sweep leaves out what the one before it decided, and the round a conflict starts is the one those sweeps found.
 * @param ctx the pool's context
 * @param entry the finished run
 * @param where the sweeps' inputs
 * @param where.urls the run's open pull requests
 * @param where.found the stack members found for the run
 * @param where.bases the notes the base sweep decided
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
async function decideNotes(ctx: PoolContext, entry: Entry, { urls, found, bases, sayCannotRestack }: { urls: readonly string[]; found: readonly FoundMember[]; bases: Notes; sayCannotRestack: () => void }): Promise<{ notes: Record<string, string>; feedback: string[]; conflicts: ConflictOn }> {
  const facts = new Map<string, StackMergeFacts | null>();
  const restacks = await sweepRestacks(ctx, entry, { urls, bases, facts, found, sayCannotRestack });
  const decided = new Set([...Object.keys(bases), ...restacks.moved]);
  const follows = await sweepFollows(ctx, entry, { urls, members: found, skip: decided, facts });
  const merges = await sweepStackMerges(ctx, entry, { urls, skip: new Set([...decided, ...follows.moved]), facts });
  return {
    notes: noteOf(urls, { bases, restacks: restacks.notes, follows: follows.notes, merges }),
    feedback: [...restacks.feedback, ...follows.feedback],
    conflicts: { ...restacks.conflicts, ...follows.conflicts },
  };
}

/**
 * Records the notes a run's pull requests show, when they changed from `previous`.
 * @param ctx the pool's context
 * @param entry the finished run
 * @param where the notes and the notes recorded before
 * @param where.notes the notes now
 * @param where.previous the notes recorded before
 */
function recordNotes(ctx: PoolContext, entry: Entry, { notes, previous }: { notes: Record<string, string>; previous: Notes }): void {
  const next = Object.keys(notes).length === 0 ? undefined : notes;
  if (JSON.stringify(next ?? {}) !== JSON.stringify(previous)) update(ctx, (queue) => recordRetargets(queue, entry.ticket.key, next));
}

/** The one note each of `urls` shows, in the order of what it needs first: its base (`bases`), a restack that conflicts or was refused (`restacks`), a follow that did (`follows`), its stack merge (`merges`), then that it was restacked. PURE.
 * @param urls the run's open pull requests
 * @param where the notes each sweep decided
 * @param where.bases the notes of the base sweep
 * @param where.restacks the notes of the restack sweep
 * @param where.follows the notes of the follow sweep
 * @param where.merges the notes of the stack merge sweep
 */
function noteOf(urls: readonly string[], { bases, restacks, follows, merges }: { bases: Notes; restacks: Notes; follows: Notes; merges: Notes }): Record<string, string> {
  const notes: Record<string, string> = { ...bases };
  for (const url of urls) {
    const note = noteFor(url, { bases, restacks, follows, merges });
    if (note !== undefined) notes[url] = note;
  }
  return notes;
}

function noteFor(url: string, { bases, restacks, follows, merges }: { bases: Notes; restacks: Notes; follows: Notes; merges: Notes }): string | undefined {
  const restack = restacks[url];
  return bases[url] ?? (restack !== undefined && isRestackProblemNote(restack) ? restack : undefined) ?? follows[url] ?? merges[url] ?? restack;
}
