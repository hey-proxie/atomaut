// @ts-check

import { attemptAsync } from "../../lib/attempt.ts";
import type { HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { isBeingPublished } from "../board-view/pull-status-and-notes/publish-state.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { cancelCompetition } from "../competition/board/competing.ts";
import { heldPlanOf, retryHeldPlan } from "../held-plans/held-plans.ts";
import type { Retried } from "../held-plans/held-plans.types.ts";
import { heldWorkIn } from "../plan-stops/held-work.ts";
import { isStoppedAtPlan } from "../plan-stops/stopped-at-plan.ts";
import { cloneOnDemand, organisationRepositoryNamed } from "../pool-prepare/pool-org-repos.ts";
import { close, end, restoreWorkingState } from "../pool-settle/run-end.ts";
import { filedOf } from "../pool-tracker/pool-board-runs/tickets-made.ts";
import { openPullsFound, openPullsRead } from "../pull-reading/opened-pulls.ts";
import { openPullSentence } from "../queue/person-actions/open-pull-refusal.ts";
import { retry as retryQueued } from "../queue/person-actions/queue-retry.ts";
import { retryRefusal } from "../queue/person-actions/queue-retry-refusal.ts";
import type { Entry, ProposedEdit, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { clearEdit, dismiss as dismissFinished, isLive, proposedEdit, remove as removeQueued, replace } from "../queue/queue-entries-and-outcomes.ts";
import { recordRepos, respond as respondQueued, unpark } from "../queue/queue-transitions.ts";
import { stopWriter, writerOf } from "../queue-store/queue.ts";
import { syncRepositoryMoves } from "../repo-holds/moved-signals.ts";
import type { DismissHow, Release } from "./index.types.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import type { PoolContext } from "./pool-context.types.ts";
import { worktreesIn } from "./pool-paths.ts";
import { forgetRun, log, messageOf, runPlace, update, writerPlace } from "./pool-state.ts";

/**
 * Stop a live run: close its workspace and keep its worktrees.
 * @param context the pool's context: its store, clock and tracker
 * @param key the ticket key of the run
 */
export function stop(context: PoolContext, key: string): void {
  const { store } = context;
  const entry = store.get().entries.find((item) => item.ticket.key === key && isLive(item));
  if (entry !== undefined) end(context, entry, { kind: "stopped" });
}

/**
 * A person pressed Respond to review: a round that answers the run's open pull requests, or the ones the code host holds for its ticket when its record holds none, is queued, whatever its outcome ended on. A run whose workspace
 * is still open (parked) has it closed first, because a second workspace would take the same herdr name. A finished run whose record holds no open pull request may still have one on the code host, which a crash that emptied the record did not close.
 * The run is read again after the code host answers, since a run closed or started meanwhile is not parked, or refused, as it was. Rejects, naming why, when Respond cannot act, and
 * nothing is closed then: the refusal is asked of the queue as if the workspace were closed already. A workspace herdr will not close leaves the run parked.
 * @param context the pool's context: its store, clock and tracker
 * @param key the ticket key of the run
 */
export async function respond(context: PoolContext, key: string): Promise<void> {
  const { now, store } = context;
  const looked = store.get().entries.find((item) => item.ticket.key === key);
  const found = looked?.phase === "finished" && openPulls(looked).length === 0 ? await openPullsFound(context, looked) : [];
  const entry = store.get().entries.find((item) => item.ticket.key === key);
  const parked = entry !== undefined && isParked(entry);
  respondQueued(parked ? unpark(store.get(), key) : store.get(), key, { now: now(), foundOnHost: found });
  if (parked) await close(context, key);
  update(context, (queue) => respondQueued(queue, key, { now: now(), foundOnHost: found }));
}

/**
 * A person pressed Retry: the run is queued again with a fresh worker. A run that ended `wrong-repo` naming a repository of the organisation is queued in that repository, which is cloned first if this machine has none, so
 * Retry does what the board does by itself (`settleWrongRepo`); one naming anything else is queued as it was. A `wrong-repo` run holds its workspace (it is parked), which is closed first, because a second workspace would take the same
 * herdr name. So is a planning run that stopped at its plan (HEY-499), when none of its worktrees holds a commit or a changed file: its planner has finished. With work there it is refused, naming what each holds. Any other
 * parked run still has an agent a person may answer, so it is not retried until Close has ended it. A second press of Retry while the clone runs finds the run queued, which is what was asked.
 * A run whose plan is held is not planned from nothing (HEY-589): {@link retryHeldPlan} attaches the plan or queues a planner that amends it, and the answer says which.
 * THROWS, naming why, when the run cannot be retried or its repository cannot be cloned, and nothing is closed then. A workspace herdr will not close leaves the run parked.
 * @param context the pool's context: its store, clock and tracker
 * @param key the ticket key of the run
 */
export async function retryRun(context: PoolContext, key: string): Promise<Retried | undefined> {
  const entry = context.store.get().entries.find((item) => item.ticket.key === key);
  if (entry === undefined) throw new Error(`${key} is not on the board`);
  refuseUnretryable(entry);
  if (isStoppedAtPlan(entry)) await refuseHeldWork(context, entry);
  const held = await heldPlanOf(context, entry);
  if (held !== null) return retryHeldPlan({ context, entry, held, isStillFinished: () => isStillFinishedAsBefore(context, key, entry) });
  await queueAgain(context, entry);
}

/** Queue the run `entry` of the pool `context` again with a fresh worker, closing the workspace it still holds: see {@link retryRun}. */
async function queueAgain(context: PoolContext, entry: Entry): Promise<void> {
  const { now } = context;
  const { key } = entry.ticket;
  const repository = await repositoryToRetryIn(context, entry, key);
  if (!isStillFinishedAsBefore(context, key, entry)) return;
  if (isParked(entry)) await close(context, key);
  update(context, (queue) => (repository === null ? retryQueued(queue, key, { now: now() }) : placedIn(retryQueued(queue, key, { now: now() }), key, repository)));
}

function refuseUnretryable(entry: Entry): void {
  const answerable = isParked(entry) && entry.outcome?.kind !== "wrong-repo" && !isStoppedAtPlan(entry);
  const refusal = retryRefusal(answerable ? entry : { ...entry, workspace: undefined });
  if (refusal !== null) throw new Error(`${refusal}, so it was not retried`);
}

/** THROWS, naming what each worktree of `entry`'s run holds, when one holds work, and records its worktrees in the queue of `context`, so that the run's next `act` names Close first. */
async function refuseHeldWork(context: PoolContext, entry: Entry): Promise<void> {
  const { key } = entry.ticket;
  const { folder } = runPlace(context, entry);
  const repositories = worktreesIn(folder);
  const held = await heldWorkIn(context.git, folder, repositories);
  if (held.length === 0) return;
  update(context, (queue) => recordRepos(queue, key, repositories));
  const words = held.map(({ repository, holds }) => `${repository} ${holds}`).join("; ");
  throw new Error(`${key} still holds its workspace: close it first (${words}), so it was not retried`);
}

async function repositoryToRetryIn(context: PoolContext, entry: Entry, key: string): Promise<string | null> {
  const named = entry.outcome?.kind === "wrong-repo" ? await organisationRepositoryNamed(context, entry.outcome.where) : null;
  return named === null ? null : await cloneForRetry(context, named, key);
}

function isStillFinishedAsBefore(context: PoolContext, key: string, entry: Entry): boolean {
  const current = context.store.get().entries.find((item) => item.ticket.key === key);
  if (current === undefined) throw new Error(`${key} left the board while the retry was being prepared, so it was not retried`);
  if (current.phase !== "finished") return false;
  if (JSON.stringify(current.outcome) !== JSON.stringify(entry.outcome)) throw new Error(`${key} ended differently while the retry was being prepared, so it was not retried`);
  return true;
}

/**
 * The key of the clone of `repository`, cloned first when there is none. THROWS, naming the run that was not retried, when it cannot be cloned.
 * @param context the pool's context, which clones on demand
 * @param repository the organisation's repository the run is queued in
 * @param key the ticket key of the run that was not retried, for the message
 */
async function cloneForRetry(context: PoolContext, repository: HostRepository, key: string): Promise<string> {
  try {
    return await cloneOnDemand(context, repository);
  } catch (error) {
    throw new Error(`${repository.fullName} is in the organisation but could not be cloned (${messageOf(error).split("\n", 1)[0]}), so ${key} was not retried`, { cause: error });
  }
}

/** `queue` with ticket `key`'s run, once it is queued again, planned for `repository`: after the retry, which builds the entry afresh and so would drop it. PURE. */
const placedIn = (queue: Queue, key: string, repository: string): Queue => replace(queue, key, (entry) => (entry.phase === "queued" ? { ...entry, plannedRepo: repository } : entry));

/**
 * The person stopped a new-ticket run: its workspace is closed, and the tickets it has made stay. A run that has ended is left as it is. A run making its
 * tickets has no workspace left to close, since its agent ended when its outcome was read.
 * @param context the pool's context: its store, clock and tracker
 * @param id the id of the new-ticket run
 */
export function stopWriterRun(context: PoolContext, id: string): void {
  const { now, store } = context;
  const run = writerOf(store.get(), id);
  if (run === undefined || run.phase === "finished") return;
  const { name } = writerPlace(context, run);
  if (run.workspace) closeWorkspaceLater(context, run.workspace);
  forgetRun(context, name);
  const filed = filedOf(context, run);
  update(context, (queue) => stopWriter(queue, id, { now: now(), stopped: { tickets: filed.tickets, problem: filed.problem } }));
}

/**
 * Write a run's proposed edit to its ticket's title and description, on a person's request. The ticket is read first: when its text is no
 * longer the text the proposal was made against, nothing is written and the proposal stays. The proposal is dropped once the tracker has the edit.
 * Throws, with the reason, when it cannot be applied.
 * @param context the pool's context: its store and tracker
 * @param key the ticket key of the run whose edit is applied
 */
export async function applyEdit(context: PoolContext, key: string): Promise<void> {
  const { source, store } = context;
  const entry = store.get().entries.find((item) => item.ticket.key === key);
  const edit = entry === undefined ? undefined : proposedEdit(entry);
  if (edit === undefined) throw new Error(`${key} has no proposed edit to apply`);
  if (source.updateTicketText === undefined) throw new Error(`this tracker cannot edit ${key}'s text`);
  const fresh = await source.read(key);
  if (fresh === null) throw new Error(`the tracker has no ticket ${key}`);
  refuseIfTicketChanged(edit, fresh, key);
  await source.updateTicketText(key, { ...(edit.title !== undefined && { title: edit.title }), ...(edit.description !== undefined && { description: edit.description }) });
  update(context, (queue) => clearEdit(queue, key));
}

function refuseIfTicketChanged(edit: ProposedEdit, fresh: Ticket, key: string): void {
  if (edit.base === undefined || fresh.title !== edit.base.title || fresh.description !== edit.base.description) {
    throw new Error(`the ticket changed since the worker proposed this: ${key} is not written, and the proposal stays`);
  }
}

/**
 * Drop a run's proposed edit to its ticket's text, unapplied. The ticket is left as it is. Throws when the run proposes none.
 * @param context the pool's context: its store
 * @param key the ticket key of the run whose edit is dropped
 */
export function discardEdit(context: PoolContext, key: string): void {
  const { store } = context;
  const entry = store.get().entries.find((item) => item.ticket.key === key);
  if (entry === undefined || proposedEdit(entry) === undefined) throw new Error(`${key} has no proposed edit to discard`);
  update(context, (queue) => clearEdit(queue, key));
}

/**
 * Dismiss a finished run: put its ticket back where the board found it, close its workspace if it is still open (parked), then take it off the
 * board. The ticket, its branch, its worktrees and its pull requests are left as they are. Throws, naming why, for a run that is queued or live,
 * or that the publish run under way is posting, with herdr's reason when the workspace cannot be closed, and with the tracker's reason when the
 * ticket cannot be put back. The run stays on the board in either case, for another try.
 * A batch's parked tickets share one workspace: closing it unparks them all, and only this one leaves the board.
 * The ticket goes back first: a refused restore then leaves the run exactly as it was, parked and answerable. A refused close after it leaves the
 * ticket where it was put, and the run on the board, for Dismiss to try again.
 * With `refuseOpenPull`, as the MCP tool asks, a run whose ticket has an open pull request is refused too, and nothing is changed; the card's Dismiss does not ask.
 * @param context the pool's context: its store, clock and tracker
 * @param key the ticket key of the run
 * @param how what else refuses the dismissal
 */
export async function dismiss(context: PoolContext, key: string, how: DismissHow = {}): Promise<void> {
  let entry = dismissibleRun(context, key);
  if (entry !== undefined && how.refuseOpenPull === true) entry = await runWithNoOpenPull(context, entry);
  if (entry === undefined) return;
  await restoreWorkingState(context, key);
  if (isParked(entry)) await close(context, key);
  update(context, (next) => dismissFinished(next, key, context.now()));
}

/**
 * The finished run of `key` that Dismiss may take off, or undefined when the board holds none. THROWS, naming why, for one that is queued, live or being published.
 * @param context the pool's context: its store
 * @param key the ticket key of the run
 */
function dismissibleRun(context: PoolContext, key: string): Entry | undefined {
  const queue = context.store.get();
  const entry = queue.entries.find((item) => item.ticket.key === key);
  if (entry === undefined) return undefined;
  if (entry.phase === "queued") throw new Error(`${key} is queued, not finished: Remove takes it off the queue`);
  if (entry.phase !== "finished") throw new Error(`${key} is still running: Stop it first, then dismiss it`);
  if (isBeingPublished(entry, queue.publish)) throw new Error(`${key}'s pull requests are being published: dismiss it once the publish run has ended`);
  return entry;
}

/**
 * The run of `looked`'s ticket as it is once the code host has answered, when no pull request of its ticket is open: neither on its record nor, when the record held none open, on the host. The run is read again, since one
 * queued, started, given a pull request or taken off meanwhile is judged as it is then. THROWS for an open pull request, and for a host that could not be asked.
 * @param context the pool's context: its store and code host
 * @param looked the finished run as it was before the host was asked
 */
async function runWithNoOpenPull(context: PoolContext, looked: Entry): Promise<Entry | undefined> {
  const { key } = looked.ticket;
  const found = openPulls(looked).length === 0 ? await openPullsRead(context, looked) : [];
  const entry = dismissibleRun(context, key);
  if (entry === undefined) return undefined;
  const recorded = openPulls(entry);
  const open = recorded.length > 0 ? recorded : found;
  if (open === null) throw new Error(`${key}'s pull requests could not be read from the code host, so it was not dismissed: try again, or use the card's Dismiss`);
  if (open.length > 0) throw new Error(openPullSentence({ key, urls: open.map(({ url }) => url), doing: "dismissing", instead: "close or merge it first" }));
  return entry;
}

/** Why Remove takes no run of `key` that is in `phase`: a finished run is Dismiss's, and a starting or running one is Stop's. PURE. */
const removeRefusal = (key: string, phase: Exclude<Entry["phase"], "queued">): string => phase === "finished"
  ? `${key} is finished, not queued: Remove takes only a queued run off the queue; Dismiss takes a finished run off the board`
  : `${key} is ${phase}, not queued: Stop it first`;

/**
 * Take a queued run off the queue. A queued run that carries the record of a move puts its ticket back first, so Remove never leaves a ticket In
 * Progress with no run on the board. No tick starts that run while its ticket is put back, so the run Remove takes off is the one that was
 * queued. Throws, with the tracker's reason, when the ticket cannot be put back, and the run stays queued for another try. Throws, before it changes
 * anything, for a run that is on the board and not queued: a finished run is Dismiss's and a live one is Stop's, and a silent 200 over an
 * unchanged run told the caller it was gone. A key with no run is left as it is.
 * @param context the pool's context: its store, clock and tracker
 * @param key the ticket key of the run
 */
export async function remove(context: PoolContext, key: string): Promise<void> {
  const entry = context.store.get().entries.find((item) => item.ticket.key === key);
  if (entry !== undefined && entry.phase !== "queued") throw new Error(removeRefusal(key, entry.phase));
  if (entry?.movedFrom !== undefined) await putBack(context, key);
  if (entry?.competing !== undefined) await cancelCompetition(context, entry);
  update(context, (queue) => removeQueued(queue, key, context.now()));
  await listAgain(context, key);
}

/** Puts the ticket `key` of the pool `context` back to its working state, while no tick starts its run. */
async function putBack(context: PoolContext, key: string): Promise<void> {
  try { context.removing.add(key); await restoreWorkingState(context, key); }
  finally { context.removing.delete(key); }
}

/** Write `context`'s board's repo-moves list again after `key` left the queue, so its item goes with it and not at the next sweep. A list that cannot be written is said and does not fail the Remove: the run is gone, and the next sweep writes it. */
async function listAgain(context: PoolContext, key: string): Promise<void> {
  const listed = await attemptAsync(() => syncRepositoryMoves(context));
  if (!listed.ok) log(`${key}: its run is off the queue, but the list of held runs could not be written again (${messageOf(listed.error)}); the next sweep writes it`);
}

/**
 * Keeps `key`'s queued run from starting (`openChosen` passes over what `removing` names) until the answer is called, which wakes the pool.
 *
 * @param context the board
 * @param key the ticket's key
 */
export function holdStart(context: PoolContext, key: string): Release {
  context.removing.add(key);
  return () => {
    context.removing.delete(key);
    context.wake.run();
  };
}
