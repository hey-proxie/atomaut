// @ts-check
/** The tracker's view of the queue: refreshing what it says and completing merged tickets. Stacked pull requests are retargeted by `pool-tracker/retarget-stacked.ts`. */

import { attemptAsync } from "../../lib/attempt.ts";
import { noteAfterMerge } from "../after-merge/list-comment.ts";
import { syncAfterMergeChecks } from "../after-merge/sweep.ts";
import { syncBoardFiling } from "../board-filing/sweep.ts";
import { syncBoardSignals } from "../board-signals/sweep.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, writeOnTicket } from "../missing-tickets/post.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { resumeTicketWaits } from "../pool/standoff/pool-cap.ts";
import { queueSteps } from "../pool-base-merge/pool-step-stack.ts";
import { restoreStranded } from "../pool-settle/run-end.ts";
import { isHeadsToRead, readHeads, undoEarlyCompletion } from "../pool-start/pool-start.ts";
import { readBlockersRecorded } from "../pool-start/pool-start-reads.ts";
import { readPlanSteps } from "../pool-ticket-text/pool-plan-steps.ts";
import { followTicketTexts } from "../pool-ticket-text/pool-ticket-text.ts";
import { learnFromBlockers } from "../pool-ticket-text/pool-ticket-text/blocker-learning.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { completableRuns, recordPullStates, recordTrackerStates, unsettledKeys, withoutForgotten } from "../queue/queue-transitions.ts";
import { earlyCompletions } from "../queue/steps/queue-next-step/early-completion.ts";
import { releaseMergedSteps } from "../queue/steps/queue-step-release.ts";
import { recordClosedByBoard } from "../queue-store/queue.ts";
import { syncReliabilityWatches } from "../reliability/sweep.ts";
import { syncSiblingResults } from "../sibling-results/ended.ts";
import { beginTrackerPass } from "../tracker-changes/changed-tickets.ts";
import type { TrackerPass } from "../tracker-changes/changed-tickets.types.ts";
import { adoptNamedBlockers, adoptNamingPulls, releaseMergedBlockers } from "./pool-blocker-cleared.ts";
import { recordClosedWork } from "./pool-closed-work.ts";
import { readPullDeclarations, recordOverdueDeclarations } from "./pool-pull-declarations.ts";
import type { CompleteFunction, CompletionWrite, StateTypesFunction } from "./pool-tracker.types.ts";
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
 * The After-merge lines become checks of their own, which outlive their runs, and each close is posted on its ticket (A11-277). The board-reliability tickets are each watched on the figure it names and reopened once when it does not hold (A11-366). Last, the board's signals for `needs_attention` (A11-533), what each finished ticket left, for its siblings (HEY-656), and the tickets filed for the signals (A11-554). A close waiting to be posted delays none of the reads above.
 * @param context the pool's context
 */
async function syncChecks(context: PoolContext): Promise<void> {
  for (const step of untilStop([syncAfterMergeChecks, syncReliabilityWatches, syncBoardSignals, syncSiblingResults, syncBoardFiling])) await step(context);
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
