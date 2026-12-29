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
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { atRefusalLevel } from "../../herdr-agents/prompt-refusals.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { MergedDescription, MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import type { Ticket,TicketText } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { PullRead } from "../board-view/pull-review-state.types.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { PREVIOUS_PLAN_DIR } from "../brief-text/brief-ticket-text.ts";
import type { Finding } from "../brief-text/brief-ticket-text.types.ts";
import { boardRecordsOf, changeApartFromRecords, isSameApartFromRecords, withoutBoardRecords } from "../decisions/board-records.ts";
import { isAskingForWork, isPlanKept } from "../decisions/decisions-change.ts";
import { withoutDecisions } from "../decisions/ticket-decisions.ts";
import { movesNow } from "../moved-paths/read.ts";
import { stampForMoves } from "../moved-paths/stamp.ts";
import { isPlanFile, titleOfDownload } from "../plan-claims/current-plan.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { herdrRefusal } from "../pool/pool-herdr.ts";
import { isPlanning, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { promptUnlessAsked } from "../pool-resume/agent-pane.ts";
import { noteRegion } from "../pool-start/pool-overlap.ts";
import { passReadersOf } from "../pool-tracker/merged-description.ts";
import type { PassReader, PassReaders } from "../pool-tracker/merged-description.types.ts";
import { doesResumeStoppedSession, releaseWait } from "../queue/queue-blocker-wait.ts";
import { declaredByBlockerPull } from "../queue/queue-declarations.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isOlder, ticketTextRead } from "../queue/queue-held-text.ts";
import { markTicketChanged, recordBlockerDeclared, recordFindingsUnread, recordLearned, recordTicketChange, replan } from "../queue/queue-ticket-text.ts";
import type { Learned, PlannedAgainst, TicketChange } from "../queue/queue-ticket-text.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { heldRepositoryOf } from "../repo-holds/holds.ts";
import { textsFollowingPriorities } from "../start-order/follow-priority.ts";
import type { TextsRead } from "../start-order/follow-priority.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { descriptionHash, ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import { saveFindings } from "./findings-file.ts";
import { currentPlanOf, downloadPlanFolder, plannedAgainstIn } from "./plan-file-reading.ts";
import type { PreviousPlan } from "./plan-folder.types.ts";
import { doesFollowDecisions, doesHoldSessionDecisions, followDecisionsOf, holdSessionDecisionsOf, isToldNoChange } from "./pool-decisions-change.ts";
import { changeFile, changeMessage } from "./pool-ticket-change-text.ts";
import type { DeclarationRequest, FindingRequest, FoundFinding, MergedBlockerPull, PromptChange, ReplanningContext, Staleness, StaleReason, UndeclaredPull } from "./pool-ticket-text.types.ts";
export { currentPlanOf, currentPlanText, isPlanUnreadable, planDecisions, planFiles, plannedAgainstIn, planStepSection, planUnreadableWords, readPlanFile } from "./plan-file-reading.ts";

/**
 * What a queued run's planner is given of its blockers' merged pull requests, as the brief names it. PURE.
 * @param entry the queued run
 */
export const findingsOf = (entry: Pick<Entry, "learned">): Finding[] =>
  Object.entries(entry.learned ?? {}).map(([url, { key, number, title, file }]): Finding => ({ key, number, url, title, file }));

/**
 * The pull requests the run has learned from that its stamped plan does not name: a plan written before the merge cannot say how each finding applies. PURE.
 * @param entry the queued run
 */
export const unnamedFindings = (entry: Pick<Entry, "learned" | "plannedAgainst">): string[] => {
  const { plannedAgainst } = entry;
  return plannedAgainst === undefined ? [] : Object.keys(entry.learned ?? {}).filter((url) => !plannedAgainst.named.includes(url));
};

/**
 * Give each queued run the findings of its blockers' merged pull requests (A11-167): for each merged pull request a run has not learned from, the code host is asked what it found, the answer is saved
 * under the run's folder, and the run records it. A pull request the host cannot read is asked again on the next refresh, and a host that does not read findings gives none. A review round or a talk
 * session continues work that is done, and learns nothing. Every queued run, a round or a session too, also has what each merged pull request declared of its blocker's ticket recorded (A11-206), from
 * its description, which {@link recordDeclarations} says.
 * @param context the pool's context
 */
export async function learnFromBlockers(context: PoolContext): Promise<void> {
  const read = passReadersOf(context.codeHost);
  for (const entry of context.store.get().entries) {
    if (entry.phase !== "queued") continue;
    await learnFromRun(context, entry, read);
  }
}

async function learnFromRun(context: PoolContext, entry: Entry, read: PassReaders): Promise<void> {
  if (read.findings !== null && entry.review === undefined && entry.talk !== true) await learnFindings(context, entry, read.findings);
  await recordDeclarations(context, entry, read.description);
}

/**
 * Record the findings of the merged pull requests of a queued work run's blockers that it has not learned from yet.
 * @param context the pool's context
 * @param entry the queued run
 * @param read the reader of merged pull requests for this pass
 */
async function learnFindings(context: PoolContext, entry: Entry, read: PassReader<MergedFindings>): Promise<void> {
  for (const pull of unlearned(entry)) await learnFinding({ context, entry, pull, read });
}

/**
 * Record what one merged pull request of a blocker found. A read or a save that fails is said, and one that gives nothing is not: either holds the run, and is asked again on the next refresh.
 * @param where the run and the merged pull request
 * @param where.context the pool's context
 * @param where.entry the queued run
 * @param where.pull the merged pull request the run has not learned from
 * @param where.read the reader of merged pull requests for this pass
 */
async function learnFinding({ context, entry, pull, read }: FindingRequest): Promise<void> {
  const { url, blocker } = pull;
  const key = entry.ticket.key;
  const learning = await attemptAsync(async () => {
    const found = await read(url);
    if (found !== null) keepFinding({ context, key, pull, found });
    return found !== null;
  });
  if (!learning.ok) log(`${key}: what ${blocker}'s pull request found could not be read: ${messageOf(learning.error)}`);
  if (!learning.ok || !learning.value) update(context, (queue) => recordFindingsUnread(queue, key, url));
}

/** Saves `found`, what the merged pull request at `url` of `blocker` found, for the run of the ticket `key`, and records on `context` that the run learned it. */
function keepFinding({ context, key, pull: { url, blocker }, found }: FoundFinding): void {
  const learned: Learned = { key: blocker, number: found.number, title: found.title, file: saveFindings({ ctx: context, key, blocker, url, found }) };
  update(context, (queue) => recordLearned(queue, key, { url, learned }));
  log(`${key}: learns from ${blocker} (#${found.number} merged)`);
}

/**
 * The merged pull requests of a run's blockers that it has not learned from yet, each with its address and its blocker's key. PURE.
 * @param entry the queued run
 */
function unlearned(entry: Entry): MergedBlockerPull[] {
  const merged = (entry.blockers ?? []).flatMap(({ key, pulls }) => Object.entries(pulls).filter(([, state]) => state === "merged").map(([url]) => ({ url, blocker: key })));
  return merged.filter(({ url }) => entry.learned?.[url] === undefined);
}

/**
 * Record what each merged pull request of a queued run's blockers declared of its blocker's ticket (A11-206), once for each: a blocker whose pull request said `Partial:` has more to come, so the run waits for it
 * (`board-view/pull-status-and-notes/`). A pull request the code host cannot read (`null`, or a refusal) records nothing, so the run keeps waiting and the next refresh asks again. A code host that reads no bodies
 * (`read` is null) cannot say, so every merged pull request records `none`, and the run follows A11-154's rule on the pull requests' states alone.
 * @param context the pool's context
 * @param entry the queued run
 * @param read the reader of merged pull requests for this pass, or null when the code host reads none
 */
async function recordDeclarations(context: PoolContext, entry: Entry, read: PassReader<MergedDescription> | null): Promise<void> {
  const due = undeclared(entry);
  if (read === null) recordUnreadable(context, entry, due);
  else for (const pull of due) await recordDeclaration({ context, entry, pull, read });
}

/**
 * The merged pull requests of a run's blockers whose declaration it has not recorded yet, each with its address, its blocker's key and how many pull requests that blocker links. PURE.
 * @param entry the queued run
 */
function undeclared(entry: Entry): UndeclaredPull[] {
  const merged = (entry.blockers ?? []).flatMap(({ key, pulls }) => Object.entries(pulls).filter(([, state]) => state === "merged").map(([url]) => ({ url, blocker: key, pullCount: Object.keys(pulls).length })));
  return merged.filter(({ url }) => entry.blockersDeclared?.[url] === undefined);
}


/**
 * Record `none` for each of `due`, and say once that this code host reads no body, which is why.
 * @param context the pool's context
 * @param entry the queued run
 * @param due the merged pull requests whose declaration is not recorded
 */
function recordUnreadable(context: PoolContext, entry: Entry, due: readonly UndeclaredPull[]): void {
  if (due.length === 0) return;
  log(`${entry.ticket.key}: this code host cannot read a pull request's body, so ${[...new Set(due.map(({ blocker }) => blocker))].join(", ")}'s merged pull requests count as complete`);
  for (const { url } of due) update(context, (queue) => recordBlockerDeclared(queue, entry.ticket.key, { url, declared: { kind: "none" } }));
}

/**
 * Record what one merged pull request of a blocker declared, read through `read`. A refusal is said, and asked again on the next refresh.
 * @param where the run and the merged pull request
 * @param where.context the pool's context
 * @param where.entry the queued run
 * @param where.pull the merged pull request whose declaration is due
 * @param where.read the reader of merged pull requests for this pass
 */
async function recordDeclaration({ context, entry, pull, read }: DeclarationRequest): Promise<void> {
  const { url, blocker, pullCount } = pull;
  const recorded = await attemptAsync(async () => {
    const found = await read(url);
    if (found === null) return;
    const declared = declaredByBlockerPull(found.body, blocker, { pullCount, keywords: context.source.keywords ?? DEFAULT_KEYWORDS });
    update(context, (queue) => recordBlockerDeclared(queue, entry.ticket.key, { url, declared }));
    readAnswered(context, `declared ${url}`);
  });
  if (!recorded.ok) readMissed(context, { key: `declared ${url}`, service: "github", words: `${entry.ticket.key}: what ${blocker}'s pull request declared could not be read, and is asked again at the next refresh: ${messageOf(recorded.error)}`, undone: "what merged pull requests declared is not recorded" });
}

/**
 * The change from the text `from` to the text `to`, noticed now.
 * @param context the pool's context
 * @param from the text before the change
 * @param to the text after the change
 */
const changeOf = (context: PoolContext, from: string, to: string): TicketChange => ({ at: context.now(), from, to });

/**
 * Whether this machine can write a stale plan again: it has a planner, and the tracker detaches a plan.
 * @param context the pool's context
 */
const canReplan = (context: PoolContext): context is ReplanningContext => context.settings.planner !== null && hasFeatures(context.source, "detachPlan");

/** Whether the reviewer waits on the ticket's Decisions for the head `read` found: it blocked it, or asks a decision on it (HEY-82), posted or not. PURE. */
const isAwaitingDecisions = (read: PullRead | undefined): boolean => read?.verdict === "changes requested" || read?.verdict === "needs a decision" || read?.decision !== undefined;

/**
 * Whether a finished run holds an open pull request whose head the reviewer has blocked (A11-250) or asks a decision on (HEY-82): a change to its ticket's Decisions may answer that, so the run's copy of the text is kept current.
 * @param context the pool's context
 * @param entry the run
 */
const hasBlockedPull = (context: PoolContext, entry: Entry): boolean =>
  entry.phase === "finished" && openPulls(entry).some(({ url }) => isAwaitingDecisions(context.pullReads.get(url)));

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
 * The runs whose descriptions are followed: queued work runs with a stamped plan, live runs whose text is known and whose agent is not planning (A11-167), finished runs that hold a blocked pull request, whose
 * Decisions the reviewer re-reads (A11-250), finished runs with a pull request open, whose Decisions start a round when they gain lines (A11-305), talk sessions and planner's rounds on one, whose new Decisions are held (HEY-348, HEY-380), and rounds queued to answer one, which take the next free slot when they do (HEY-135).
 * @param context the pool's context
 */
function watchedKeys(context: PoolContext): string[] {
  const { store } = context;
  const watched = store.get().entries.filter((entry) => {
    if (isToldNoChange(entry)) return isWatchedUntold(entry);
    if (entry.review !== undefined && entry.phase === "queued") return doesFollowDecisions(entry) || isWaitingOnDecision(entry);
    if (hasBlockedPull(context, entry) || doesFollowDecisions(entry) || isWaitingOnDecision(entry)) return true;
    if (entry.phase === "queued") return entry.plan === undefined && entry.plannedAgainst !== undefined && !doesResumeStoppedSession(entry) && canReplan(context);
    return entry.phase === "running" && entry.briefedAgainst !== undefined && !isPlanning(context, entry);
  });
  return [...new Set(watched.map(({ ticket }) => ticket.key))];
}

/** Whether the run `entry`, whose open session is told of no change, is watched: to hold its decisions, or, for a queued planner's round that waits on other tickets, to end that wait. PURE. */
const isWatchedUntold = (entry: Entry): boolean => doesHoldSessionDecisions(entry) || (entry.talk !== true && isWaitingOnDecision(entry));

/** Whether the queued run `entry` is held by a wait its worker declared on other tickets, and the text the worker was last given is known: a decision the ticket gains after that ends the wait (HEY-248). PURE. */
const isWaitingOnDecision = (entry: Entry): boolean => entry.phase === "queued" && (entry.stoppedForBlocker?.keys.length ?? 0) > 0 && entry.briefedAgainst !== undefined;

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
 * Whether a live run is told now: its worker is at work, and a change is not already on its way to it.
 * @param context the pool's context
 * @param entry the run
 */
const isToldNow = (context: PoolContext, entry: Entry): boolean => isAtWork(entry) && !context.telling.has(entry.ticket.key);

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

async function promptChange({ context, entry, before, read }: PromptChange): Promise<void> {
  const place = runPlace(context, entry);
  const path = join(place.dir, `ticket-changed-${(entry.ticketChanges?.length ?? 0) + 1}.md`);
  writeFileSync(path, changeFile(before, read, recordsNow(context, entry)));
  await promptUnlessAsked(context, place, { text: changeMessage(path), resent: true });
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

/**
 * Why a queued run's stamped plan must be written again against `fresh`, or null when it holds: the description changed, a blocker's findings reached the run after the plan was written, or a merged pull request split or removed a file the plan names (`moved`, HEY-444). The board's own entries (`records`) make no plan stale. PURE.
 * A run the board stopped while it worked resumes its own session; its worker was told of a change as it happened (A11-169), and reads its blockers' work in its brief (A11-272).
 * @param entry the queued run
 * @param fresh the ticket as it reads now
 */
function staleReason(entry: Entry, fresh: Ticket, { records, moved }: Staleness): StaleReason | null {
  if (doesResumeStoppedSession(entry)) return null;
  const areAllRenamed = moved.every(({ to }) => to !== null);
  if (entry.plannedAgainst === undefined) return areAllRenamed ? null : "moved";
  if (isDescriptionStale(entry, fresh.description, records)) return "description";
  if (unnamedFindings(entry).length > 0) return "findings";
  return areAllRenamed ? null : "moved";
}

const STALE_WORDS: Readonly<Record<StaleReason, string>> = {
  description: "the ticket changed since it was written",
  findings: "a blocker's findings reached it after it was written",
  moved: "a merged pull request split or removed a file it names",
};

/**
 * Whether the description `now` makes the plan stamped on `entry` stale: it is not the text the plan was written against, and the change is not one the run goes on through (HEY-248). A run with a merged plan step keeps its plan when only its
 * Decisions changed and none of the new ones starts with `Re-plan`: its brief carries the whole ticket and says a decision overrides the plan, so it starts its next step on the plan it has. A run with no merged step is planned again on any change, but a recorded Start anyway (HEY-297).
 * One predicate for the stale mark and the re-plan, so a card never says a plan is stale when it will not be planned again. The board's own entries (`records`) make no plan stale. PURE.
 */
function isDescriptionStale(entry: Entry, now: string, records: readonly string[]): boolean {
  const stamp = entry.plannedAgainst;
  if (stamp === undefined || stamp.hash === descriptionHash(now) || isSameApartFromRecords(stamp.description, now, records)) return false;
  const mergedSteps = entry.steps?.length ?? 0;
  const isOnlyDecisions = withoutDecisions(withoutBoardRecords(stamp.description, records)) === withoutDecisions(withoutBoardRecords(now, records));
  return !(isOnlyDecisions && isPlanKept(changeApartFromRecords(stamp.description, now, records), mergedSteps));
}

/** The plan files of `ticket` in `context` that the stale stamp lists by `titles`, copied into the run's `previous-plan` folder under the names they were attached as, beside the superseded stamped plans the tracker still holds. */
async function copyPreviousPlan(context: PoolContext, ticket: Ticket, titles: readonly string[]): Promise<PreviousPlan> {
  const { plan } = context.settings;
  const { kept, superseded } = await downloadPlanFolder(context, ticket);
  const directory = join(ticketDirectory(context.settings, ticket.key), PREVIOUS_PLAN_DIR);
  mkdirSync(directory, { recursive: true });
  const stamped = superseded.filter((path) => plannedAgainstIn([path], plan) !== null).map((path) => copyInto(directory, path));
  const listed = kept.filter((path) => titles.includes(titleOfDownload(path))).map((path) => copyInto(directory, path));
  const current = plan === null ? null : currentPlanOf(kept, plan);
  return { copies: [...new Set([...stamped, ...listed])], superseded: stamped.map(titleOfDownload), current: current === null ? null : titleOfDownload(current) };
}

/** `path` copied into `directory` under its title, in place of what is there, a link included; a file already there is left. */
function copyInto(directory: string, path: string): string {
  const copy = join(directory, titleOfDownload(path));
  if (copy === path) return copy;
  rmSync(copy, { force: true });
  copyFileSync(path, copy);
  return copy;
}
