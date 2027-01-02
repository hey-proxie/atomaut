// @ts-check
/**
 * module: a run follows the latest text of its ticket -- the stale plan, the change sent to a live worker, and what a blocker's merged pull request found (A11-167, ADR 0005)
 *
 * A TICKET'S DESCRIPTION CAN CHANGE AFTER IT IS QUEUED OR PLANNED. The board tells a change by the hash of the description (`ticket-read.ts`), never by `updatedAt`, which the tracker moves on every state move and
 * attachment the board makes itself. Three things follow from it:
 *   - a queued run whose plan was stamped with another hash is marked stale, and re-planned before its worker starts (`replanStale`): the stale plan and the files its stamp lists are copied for the planner and
 *     detached from the ticket, because the planning skill refuses a ticket that already has a plan and two attached plans would give the worker two approaches;
 *   - a run that is live is sent the change as a message through herdr (`tellLiveRuns`), and its next round's brief carries the new text anyway;
 *   - a queued run whose blocker's pull request has merged is given what that pull request found (`learnFromBlockers`), and a plan written before the merge is written again with it. The same read records what the pull request declared of its blocker's ticket (A11-206).
 * A plan with no stamp, such as one a person attached, is never read as stale: nothing records the text it was written against.
 */

import { writeFileSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { atRefusalLevel } from "../../herdr-agents/prompt-refusals.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { Ticket, TicketText } from "../../plugins/contracts/tracker-records.types.ts";
import { PREVIOUS_PLAN_DIR } from "../brief-text/brief-ticket-text.ts";
import { boardRecordsOf, changeApartFromRecords, isSameApartFromRecords } from "../decisions/board-records.ts";
import { isAskingForWork } from "../decisions/decisions-change.ts";
import { movesNow } from "../moved-paths/read.ts";
import { stampForMoves } from "../moved-paths/stamp.ts";
import { isPlanFile, titleOfDownload } from "../plan-claims/current-plan.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { herdrRefusal } from "../pool/pool-herdr.ts";
import { log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { promptUnlessAsked } from "../pool-resume/agent-pane.ts";
import { isResultWritten } from "../pool-settle/pool-outcome.ts";
import { noteRegion } from "../pool-start/pool-overlap.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isOlder, ticketTextRead } from "../queue/ticket-reads/queue-held-text.ts";
import { markTicketChanged, recordTicketChange, replan } from "../queue/ticket-reads/queue-ticket-text.ts";
import type { PlannedAgainst, TicketChange } from "../queue/ticket-reads/queue-ticket-text.types.ts";
import { doesResumeStoppedSession, releaseWait } from "../queue/waits/queue-blocker-wait.ts";
import { heldRepositoryOf } from "../repo-holds/holds.ts";
import { textsFollowingPriorities } from "../start-order/follow-priority.ts";
import type { TextsRead } from "../start-order/follow-priority.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { descriptionHash, ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import { downloadPlanFolder, plannedAgainstIn, readCurrentPlan } from "./plan-files.ts";
import type { PreviousPlan } from "./plan-folder.types.ts";
import { followDecisionsOf, holdSessionDecisionsOf, isToldNoChange } from "./pool-decisions-change.ts";
import { changeFile, changeMessage } from "./pool-ticket-change-text.ts";
import type { PromptChange, ReplanningContext } from "./pool-ticket-text.types.ts";
import { canReplan, isDescriptionStale, STALE_WORDS, staleReason } from "./pool-ticket-text/plan-staleness.ts";
import { hasBlockedPull, isWaitingOnDecision, watchedKeys } from "./pool-ticket-text/watched-runs.ts";
export { isPlanUnreadable, planDecisions, planFiles, plannedAgainstIn, plannedAgainstOf, planStepSection, planUnreadableWords, readCurrentPlan, readCurrentPlanText } from "./plan-files.ts";

/**
 * The change from the text `from` to the text `to`, noticed now.
 * @param context the pool's context
 * @param from the text before the change
 * @param to the text after the change
 */
const changeOf = (context: PoolContext, from: string, to: string): TicketChange => ({ at: context.now(), from, to });

/**
 * Read with `read` the tickets of the watched runs of `context` ({@link watchedKeys}) and of every unfinished one, each following its ticket's priority (HEY-312). For the watched runs alone a changed description is acted on (A11-167): a stamped plan is
 * marked stale (and the mark goes when the planned text is back), and a live run is sent the change. A text older than the run's copy changes nothing, nor does a source that cannot give texts. Throws when the tracker cannot be asked; the next refresh asks again.
 * Read again now the await is over: a run may have started, been stopped or been planned again meanwhile.
 * @param context the pool's context
 * @param read reads the tickets' texts, none when the tracker cannot give them
 */
export async function followTicketTexts(context: PoolContext, read: TextsRead | undefined): Promise<void> {
  const { store } = context;
  if (read === undefined) return;
  const watched = watchedKeys(context);
  const texts = await textsFollowingPriorities(context, read, watched);
  const listedEntries = store.get().entries.filter((candidate) => watched.includes(candidate.ticket.key));
  for (const listed of listedEntries) {
    await followListedText(context, listed.ticket.key, texts.get(listed.ticket.key));
  }
}

/**
 * Follow the text of one watched run's ticket, as the queue holds the run now. A live run is told without holding the loop (A11-282), so the queue moves between two runs: each is taken as the queue holds it now.
 * The Region of a ticket whose text changed is the one the overlap hold claims for it (A11-374).
 * @param context the pool's context
 * @param key the ticket's key
 * @param text the ticket's text as the tracker gave it, or none when it gave none
 */
async function followListedText(context: PoolContext, key: string, text: TicketText | undefined): Promise<void> {
  const entry = context.store.get().entries.find((candidate) => candidate.ticket.key === key);
  if (entry === undefined || text === undefined || isOlder(text.updatedAt, entry.ticket.updatedAt)) return;
  const read = ticketReadOf({ description: text.description, updatedAt: text.updatedAt }, context.now());
  noteRegion(context, entry.ticket.key, read.description);
  releaseOnDecision(context, entry, read);
  holdSessionDecisionsOf(context, entry, read);
  if (!isToldNoChange(entry)) await followRun(context, entry, read);
}

/** What a changed text asks of the run `entry`, as `read` reads its ticket on `context`'s board, by where the run is. A talk session and a planner's round are told nothing ({@link isToldNoChange}), so neither comes here. */
async function followRun(context: PoolContext, entry: Entry, read: TicketRead): Promise<void> {
  if (entry.phase === "queued" && entry.review !== undefined) followDecisionsOf(context, entry, read);
  else if (entry.phase === "queued" && !doesResumeStoppedSession(entry)) await followQueued(context, entry, read);
  else if (entry.phase === "finished") followFinished(context, entry, read);
  else await tellLiveRun(context, entry, read);
}

/**
 * A decision on the ticket of the run `entry`, as `read` reads it on `context`'s board, that the worker of a run held by a wait on other tickets has not been given ends the wait on every ticket it names (HEY-248): `briefedAgainst` is the last text the worker was given, so a decision it lacks was
 * added after the wait was declared, through `add_decision` or a hand edit in the tracker alike. The board does not judge from the wording whether the decision is about the wait: a worker that still needs the ticket declares the wait again. It writes the queue once.
 * @param context the pool's context
 * @param entry the run
 * @param read the ticket as it reads now
 */
function releaseOnDecision(context: PoolContext, entry: Entry, read: TicketRead): void {
  if (!isWaitingOnDecision(entry) || !isAskingForWork(changeApartFromRecords(entry.briefedAgainst?.description, read.description, recordsNow(context, entry)))) return;
  update(context, (queue) => releaseWait(queue, { key: entry.ticket.key, blockers: null, by: "decision", now: context.now() }));
  log(`${entry.ticket.key}: a decision was added to its ticket after its worker declared a wait on ${entry.stoppedForBlocker?.keys.join(", ")}, so the run no longer waits on ${entry.stoppedForBlocker?.keys.length === 1 ? "it" : "them"} and starts with its own session`);
}

/**
 * The Decisions records of a run's ticket as the board holds them now.
 * @param context the pool's context
 * @param entry the run
 */
const recordsNow = (context: PoolContext, entry: Entry): readonly string[] => boardRecordsOf(context.store.get(), entry.ticket.key);

/**
 * A finished run's ticket was read: a decision it gained starts a round (A11-305), and a run that holds a blocked pull request keeps its copy of the text current for the reviewer (A11-250).
 * @param context the pool's context
 * @param entry the finished run
 * @param read the ticket as it reads now
 */
function followFinished(context: PoolContext, entry: Entry, read: TicketRead): void {
  followDecisionsOf(context, entry, read);
  if (hasBlockedPull(context, entry)) readHeldText(context, entry, read);
}

/**
 * Move a finished run's copy of its ticket's description on to what the ticket says now (A11-250), for the reviewer's next brief. Nothing is written when the text is the one it holds.
 * @param context the pool's context
 * @param entry the finished run
 * @param read the ticket as it reads now
 */
function readHeldText(context: PoolContext, entry: Entry, read: TicketRead): void {
  if (entry.ticket.description !== read.description) update(context, (queue) => ticketTextRead(queue, entry.ticket.key, read));
}

/**
 * Follow a queued work run's ticket text: mark its plan stale, and re-plan it now when a repository holds it (HEY-211). A held run never starts, so `replanStale` at its start would never reach it, and the re-plan is what drops
 * the moved repository from its plan, for the run `entry` as `read` reads its ticket on `context`'s board. An unheld run is planned again at its start, and a run filed on another board is not planned here. A re-plan that fails is said and tried again at the next refresh.
 * @param context the pool's context
 * @param entry the queued run
 * @param read the ticket as it reads now
 */
async function followQueued(context: PoolContext, entry: Entry, read: TicketRead): Promise<void> {
  markStale(context, entry, read);
  const now = context.store.get();
  const current = now.entries.find((candidate) => candidate.ticket.key === entry.ticket.key);
  if (current === undefined || !isHeldWorkHere(current, now)) return;
  const replanned = await attemptAsync(() => replanStale(context, current, { ...current.ticket, description: read.description }));
  if (!replanned.ok) log(`${current.ticket.key}: its stale plan could not be planned again while its repository is held, and is tried again at the next refresh: ${messageOf(replanned.error)}`);
}

/** Whether `entry` is a work run here that a repository holds on `queue`: not a planning run, and not one filed on another board, which is planned there. PURE. */
const isHeldWorkHere = (entry: Entry, queue: Queue): boolean => entry.plan === undefined && entry.refiled === undefined && heldRepositoryOf(entry, queue) !== undefined;

/**
 * Mark a queued run's plan stale when the ticket no longer has the description it was stamped with, and clear the mark when it has it again. The mark shows the ticket as it is now: a second edit moves it on, and the text the plan was written against comes back, it goes.
 * @param context the pool's context
 * @param entry the queued run
 * @param read the ticket as it reads now
 */
function markStale(context: PoolContext, entry: Entry, read: TicketRead): void {
  const stamp = entry.plannedAgainst;
  if (stamp === undefined || entry.plan !== undefined) return;
  const isStale = isDescriptionStale(entry, read.description, boardRecordsOf(context.store.get(), entry.ticket.key));
  const shown = entry.ticketChange;
  if (isStale ? shown !== undefined && descriptionHash(shown.to) === read.hash : shown === undefined) return;
  update(context, (queue) => markTicketChanged(queue, entry.ticket.key, isStale ? changeOf(context, stamp.description, read.description) : undefined));
}

/**
 * Whether a worker is at work: its run is running, and its agent waits on no dialog. PURE.
 * @param entry the run
 */
const isAtWork = (entry: Entry): boolean => entry.phase === "running" && entry.waiting !== true;

/**
 * Whether a live run is told now: its worker is at work and has not written its result, and a change is not already on its way to it.
 * @param context the pool's context
 * @param entry the run
 */
const isToldNow = (context: PoolContext, entry: Entry): boolean => isAtWork(entry) && !context.telling.has(entry.ticket.key) && !isResultWritten(runPlace(context, entry).dir);

/**
 * Send a change in a live run's ticket to its worker (A11-167): the new text and the lines that differ are written to a file beside its brief, and the agent is prompted through herdr to read it. The change is
 * recorded once the prompt has gone, and the run is then briefed against the new text; a prompt herdr refuses is said, and tried again on the next refresh.
 * @param context the pool's context
 * @param entry the live run
 * @param read the ticket as it reads now
 */
async function tellLiveRun(context: PoolContext, entry: Entry, read: TicketRead): Promise<void> {
  const { telling } = context;
  const before = entry.briefedAgainst;
  if (before === undefined || isSameApartFromRecords(before.description, read.description, boardRecordsOf(context.store.get(), entry.ticket.key)) || !isToldNow(context, entry)) return;
  telling.add(entry.ticket.key);
  const told = await attemptAsync(() => promptChange({ context, entry, before, read }));
  if (!told.ok) log(atRefusalLevel(`${entry.ticket.key} could not be told its ticket changed: ${herdrRefusal(told.error)}`, told.error));
  telling.delete(entry.ticket.key);
}

/** Prompt the live run `entry` on `context` with what `read` changed of the text `before`, and record it. A result written while the prompt was going was written without the change, which is then not counted as given (HEY-666). */
async function promptChange({ context, entry, before, read }: PromptChange): Promise<void> {
  const place = runPlace(context, entry);
  const path = join(place.dir, `ticket-changed-${(entry.ticketChanges?.length ?? 0) + 1}.md`);
  writeFileSync(path, changeFile(before, read, recordsNow(context, entry)));
  await promptUnlessAsked(context, place, { text: changeMessage(path), resent: true });
  if (isResultWritten(place.dir)) return;
  update(context, (queue) => recordTicketChange(queue, entry.ticket.key, { change: changeOf(context, before.description, read.description), read }));
}

/**
 * Re-plan a queued work run before it starts, when its plan was stamped with a description the ticket no longer has, or a blocker's findings reached it after the plan was written (A11-167). The stale plan and
 * the files its stamp lists are copied for the planner and detached from the ticket, and the run becomes a planning run on the model and effort it was first planned with. Returns the run as it is now, or the same
 * entry when its plan stands (no stamp, no planner or no way to detach a plan). A run with no recorded choice is planned on its own model and effort. Throws when the plan cannot be copied or detached: the
 * start fails, and a retry asks again.
 * @param context the pool's context
 * @param entry the queued run
 * @param fresh the ticket as it reads now
 */
export async function replanStale(context: PoolContext, entry: Entry, fresh: Ticket): Promise<Entry> {
  if (!canReplan(context)) return entry;
  const moved = doesResumeStoppedSession(entry) ? [] : await movesNow(context, entry);
  const stamp = entry.plannedAgainst ?? (await stampForMoves(context, entry, moved));
  const why = staleReason(entry, fresh, { records: boardRecordsOf(context.store.get(), entry.ticket.key), moved });
  if (stamp === undefined || why === null) return entry;
  const copies = await copyAndDetachPlan(context, entry, stamp);
  const change = why === "description" ? changeOf(context, stamp.description, fresh.description) : undefined;
  update(context, (queue) => replan(queue, entry.ticket.key, { plan: entry.plannedWith ?? { model: entry.model, effort: entry.effort }, previous: copies, change, moved, now: context.now() }));
  log(`${entry.ticket.key}: its plan is stale (${STALE_WORDS[why]}), so it is planned again before it starts`);
  return context.store.get().entries.find((candidate) => candidate.ticket.key === entry.ticket.key) ?? entry;
}

async function copyAndDetachPlan(context: ReplanningContext, entry: Entry, stamp: PlannedAgainst): Promise<string[]> {
  try {
    const copies = await copyThenDetach(context, entry, stamp);
    return copies;
  } catch (error) {
    throw new Error(`its stale plan could not be written again: ${messageOf(error)}`, { cause: error });
  }
}

/**
 * Copy the stale plan of the run `entry` for its planner, and detach on the tracker of `context` the files its `stamp` lists and every other stamped plan it holds, such as an amended plan's original (HEY-587), which would
 * end the re-plan on the old plan. An unstamped plan is a person's and is left. The current plan goes last, so an attempt cut off part way leaves the stamp and the next start plans again.
 */
async function copyThenDetach(context: ReplanningContext, entry: Entry, stamp: PlannedAgainst): Promise<string[]> {
  const { settings, source } = context;
  const { copies, superseded, current } = await copyPreviousPlan(context, entry.ticket, stamp.files);
  const isPlan = (title: string): boolean => settings.plan !== null && isPlanFile(title, settings.plan);
  const plans = [...new Set([...superseded, ...stamp.files.filter(isPlan)])].toSorted((left, right) => Number(left === current) - Number(right === current));
  await source.detachPlan(entry.ticket.key, [...stamp.files.filter((title) => !isPlan(title)), ...plans]);
  return copies;
}

/** The plan files of `ticket` in `context` that the stale stamp lists by `titles`, copied into the run's `previous-plan` folder under the names they were attached as, beside the superseded stamped plans the tracker still holds. */
async function copyPreviousPlan(context: PoolContext, ticket: Ticket, titles: readonly string[]): Promise<PreviousPlan> {
  const { plan } = context.settings;
  const { kept, superseded } = await downloadPlanFolder(context, ticket);
  const directory = join(ticketDirectory(context.settings, ticket.key), PREVIOUS_PLAN_DIR);
  await mkdir(directory, { recursive: true });
  const stamped = await copiesIn(directory, await stampedAmong(superseded, plan));
  const listed = await copiesIn(directory, kept.filter((each) => titles.includes(titleOfDownload(each))));
  const current = plan === null ? null : await readCurrentPlan(kept, plan);
  return { copies: [...new Set([...stamped, ...listed])], superseded: stamped.map(titleOfDownload), current: current === null ? null : titleOfDownload(current.path) };
}

/** The plan files among `paths` that carry the board's stamp, of those the pattern `plan` matches. */
async function stampedAmong(paths: readonly string[], plan: string | null): Promise<string[]> {
  const stamped: string[] = [];
  for (const path of paths) {
    if ((await plannedAgainstIn([path], plan)) !== null) stamped.push(path);
  }
  return stamped;
}

/** Each of `paths` copied into `directory` ({@link copyInto}), one after another; returns the copies. */
async function copiesIn(directory: string, paths: readonly string[]): Promise<string[]> {
  const copies: string[] = [];
  for (const path of paths) copies.push(await copyInto(directory, path));
  return copies;
}

/** `path` copied into `directory` under its title, in place of what is there, a link included; a file already there is left. */
async function copyInto(directory: string, path: string): Promise<string> {
  const copy = join(directory, titleOfDownload(path));
  if (copy === path) return copy;
  await rm(copy, { force: true });
  await copyFile(path, copy);
  return copy;
}
