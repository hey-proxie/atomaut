/**
 * The tracker writes a run makes as it starts, which nothing waits on: the claim, the move to the working state, and the put-back of a ticket the tracker's own integration completed while the run was partial.
 */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordMove } from "../queue/queue-entries-and-outcomes.ts";
import { earlyCompletionComment, recordCompletedByPerson, recordReopenFailure, recordReopened } from "../queue/queue-next-step.ts";
import { isPlanning, log, messageOf, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { AutomaticCompletionUndo } from "../ticket-source/source.ts";
import { claimantOf } from "../settings/settings.ts";
import { ATTACH_WAITS_MS, isTransient, MS_PER_SECOND } from "../outside-calls/attach-retry.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import type { StartMove, UndoAutomaticCompletion, WriteAttempt } from "./tracker-start-writes.types.ts";

const START_WRITE_WAITS_MS = ATTACH_WAITS_MS.slice(0, 2);

/**
 * Whether `run` carries on a ticket whose earlier pull requests merged: a later plan step, or what remains of a merged partial run (HEY-225). PURE.
 */
const isLaterRun = (run: Entry): boolean => (run.steps ?? []).length > 0 || run.continues !== undefined;

/**
 * What a run does in the tracker once its agent is open: a work run puts the ticket back first when the tracker's integration completed it between plan steps, then moves it to the working state, and a
 * work or planning run claims it for this instance. A review round moves nothing it has not moved and claims nothing, and a talk session does neither. Every step is idempotent, so a run adopted after a
 * restart (A11-240) takes the steps its start was cut short of. A later step may be queued before the tracker's integration completes the ticket on the merge of the step before it: it is put back first, so the move finds it started.
 * @param context the pool
 * @param run the run whose tracker steps are taken
 */
export async function takeTicket(context: PoolContext, run: Entry): Promise<void> {
  if (!isPlanning(context, run)) {
    if (run.review === undefined && isLaterRun(run)) await undoEarlyCompletion(context, run);
    moveTicketToWorkingState(context, run.ticket.key);
  }
  if (run.review === undefined && run.talk !== true) claimTicket(context, run.ticket.key);
}

/**
 * Ask the tracker to put back a ticket its own integration completed while the run's work was partial (A11-178), and record what it said. The integration completes a ticket on the merge of a pull request whose
 * body carries a closing word beside the ticket's key, whatever the rest of the body declares. The tracker moves such a ticket back and posts the comment ({@link earlyCompletionComment}) naming the merged pull
 * requests and what remains, and the run reads the tracker's state again on the next sweep, so its next step is queued like that of any partial run. A ticket a person completed is left alone, and the run reads
 * Completed. A refusal, a tracker that cannot undo a completion, and a completion it cannot attribute are recorded on the run, which the card flags, and the next sweep asks again. Never throws.
 * A run that has not finished reads no Completed from the tracker, so for it only the move back is recorded: a person's completion, or a failure, is the sweep's to find when the run finishes.
 * @param context the pool
 * @param entry the run whose ticket may have been completed early
 */
export async function undoEarlyCompletion(context: PoolContext, entry: Entry): Promise<void> {
  const { source } = context;
  const key = entry.ticket.key;
  const undo = source.undoAutomaticCompletion?.bind(source);
  if (undo === undefined) {
    if (entry.phase === "finished") update(context, (queue) => recordReopenFailure(queue, key, "the tracker cannot put a ticket back"));
    return;
  }
  await undoAndRecord(context, entry, undo);
}

async function undoAndRecord(context: PoolContext, entry: Entry, undo: UndoAutomaticCompletion): Promise<void> {
  const key = entry.ticket.key;
  try {
    const outcome = await undo(key, earlyCompletionComment(entry));
    recordUndone(context, entry, outcome);
  } catch (error) {
    if (entry.phase === "finished") update(context, (queue) => recordReopenFailure(queue, key, messageOf(error)));
    else log(`${key}: the tracker could not be asked whether its integration completed it: ${messageOf(error)}`);
  }
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- the note may be null, and a destructuring default would not replace null, so ?? stays
function recordUndone(context: PoolContext, entry: Entry, { reopened, by, note }: AutomaticCompletionUndo): void {
  const key = entry.ticket.key;
  if (reopened !== null) log(`${key}: the tracker's integration completed it while its work was partial; moved it back to ${reopened.from}`);
  if (reopened !== null || by === "none") update(context, (queue) => recordReopened(queue, key));
  else if (entry.phase !== "finished") return;
  else if (by === "person") update(context, (queue) => recordCompletedByPerson(queue, key));
  else update(context, (queue) => recordReopenFailure(queue, key, note ?? "the tracker did not say why"));
}

/**
 * Tell the tracker a worker has started on the ticket, by moving it to this machine's working state, and keep the state it moved it out of on
 * the run, so the board can put it back. Nothing waits on the move and nothing turns on it, so a failure is written to the board's log rather
 * than stopping the run. The move is kept in `pendingMoves` until it has resolved, so a restore that comes first waits for it. Started inside a promise, so even a source that throws before it answers cannot reach the run.
 * @param context the pool
 * @param key the ticket key of the run
 */
function moveTicketToWorkingState(context: PoolContext, key: string): void {
  const { pendingMoves, settings, source } = context;
  const { workingState } = settings;
  const move = source.moveToWorkingState?.bind(source);
  if (workingState === null || move === undefined) return;
  const pending = startMove({ ctx: context, key, workingState, move });
  pendingMoves.set(key, pending);
  void pending.then(() => {
    if (pendingMoves.get(key) === pending) pendingMoves.delete(key);
  });
}

function startMove({ ctx: context, key, workingState, move }: StartMove): Promise<void> {
  // eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-promise-try -- the write must start on a later turn, as the caller has already returned, so Promise.try (which calls it now) would change when it runs
  return Promise.resolve().then(() => bestEffort(context, () => move(key, workingState)))
  // eslint-disable-next-line unicorn/prefer-await -- the two handlers stay apart: a failed write is logged by the second, and a failure of the first handler must not be logged as a failed write
    .then(({ moved, note }) => {
      if (moved !== null) update(context, (queue) => recordMove(queue, key, moved));
      if (note !== null) log(note);
    }, (error) => log(errorLine(`${key} could not be moved to ${workingState}: ${messageOf(error)}`, { code: "tracker-write-failed", ticket: key })));
}

/**
 * A tracker write a run makes as it starts, which nothing waits on and nothing turns on (A11-345): a failure of the network or a 5xx is tried again after the first two waits of a plan attach ({@link ATTACH_WAITS_MS}: 5 s and 30 s, so a move that
 * keeps failing holds a restore of the ticket's state no longer than that), and the write that still fails throws to the caller, which writes it to the board's log. The run itself never waits on it and never crashes on it.
 * @param context the pool, with its wait
 * @param write the tracker write to make
 */
async function bestEffort<T>(context: PoolContext, write: WriteAttempt<T>): Promise<T> {
  for (let tried = 0; ; tried += 1) {
    try {
      return await write();
    } catch (error) {
      await retryWrite(context, error, tried);
    }
  }
}

async function retryWrite(context: PoolContext, error: unknown, tried: number): Promise<void> {
  if (!isTransient(error) || tried >= START_WRITE_WAITS_MS.length) throw error;
  log(`a tracker write at a run's start failed (${messageOf(error)}); trying again in ${START_WRITE_WAITS_MS[tried] / MS_PER_SECOND} s`);
  await context.wait(START_WRITE_WAITS_MS[tried]);
}

/**
 * Tell the tracker this instance holds the ticket, as a run starts on it to plan or to implement it (A11-168): another instance's queue reads the claim and does not queue the
 * ticket, and this instance's own finished run is not taken for another's. The tracker writes nothing when this instance's claim is already the latest. As with the move to the
 * working state, nothing waits on it and nothing turns on it: a failure goes to the board's log, and the run goes on. Started inside a promise, so even a source that throws before it answers cannot reach the run.
 * @param context the pool
 * @param key the ticket key of the run
 */
export function claimTicket(context: PoolContext, key: string): void {
  const { settings, source } = context;
  const claim = source.claim?.bind(source);
  if (claim === undefined) return;
  // eslint-disable-next-line unicorn/prefer-promise-try -- the claim must start on a later turn, as the caller has already returned, so Promise.try (which calls it now) would change when it runs
  void Promise.resolve().then(() => bestEffort(context, () => claim(key, claimantOf(settings))))
    .catch((error) => log(`${key} could not be claimed in the tracker: ${messageOf(error)}`));
}
