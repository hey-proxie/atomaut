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
import { boardRecordsOf, changeApartFromRecords, isSameApartFromRecords, withoutBoardRecords } from "../decisions/board-records.ts";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isOlder, ticketTextRead } from "../queue/queue-held-text.ts";
import type { PullRead } from "../board-view/pull-review-state.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { type Learned, markTicketChanged, type PlannedAgainst, recordBlockerDeclared, recordLearned, recordFindingsUnread, recordTicketChange, replan, type TicketChange } from "../queue/queue-ticket-text.ts";
import { declaredByBlockerPull } from "../queue/queue-declarations.ts";
import { isPlanning, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { agentTargetAsync } from "../pool-resume/pool-resume.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import { descriptionHash, ticketReadOf, type TicketRead } from "../ticket-source/ticket-read.ts";
import { noteRegion } from "../pool-start/pool-overlap.ts";
import { diffText, type Finding, PREVIOUS_PLAN_DIR } from "../brief-text/brief-ticket-text.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { DEFAULT_KEYWORDS, type Ticket } from "../ticket-source/source.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { heldRepoOf } from "../repo-holds/holds.ts";
import type { MergedDescription, MergedFindings } from "../../plugins/contracts/code-host.ts";
import type { TicketText } from "../../plugins/contracts/tracker.ts";
import { releaseWait, resumesStoppedSession } from "../queue/queue-blocker-wait.ts";
import { followDecisionsOf, followsDecisions, holdsSessionDecisions, holdSessionDecisionsOf, isToldNoChange } from "./pool-decisions-change.ts";
import { asksForWork, keepsPlan } from "../decisions/decisions-change.ts";
import { withoutDecisions } from "../decisions/ticket-decisions.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { textsFollowingPriorities, type TextsRead } from "../start-order/follow-priority.ts";
import { planFiles, titleOfDownload } from "./plan-file-reading.ts";
import { saveFindings } from "./findings-file.ts";
import { passReadersOf, type PassReader, type PassReaders } from "../pool-tracker/merged-description.ts";
export { isPlanUnreadable, planDecisions, planFiles, planStepSection, planTexts, planUnreadableWords, plannedAgainstIn } from "./plan-file-reading.ts";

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
export const unnamedFindings = (entry: Pick<Entry, "learned" | "plannedAgainst">): string[] =>
  entry.plannedAgainst === undefined ? [] : Object.keys(entry.learned ?? {}).filter((url) => !entry.plannedAgainst!.named.includes(url));

/**
 * Give each queued run the findings of its blockers' merged pull requests (A11-167): for each merged pull request a run has not learned from, the code host is asked what it found, the answer is saved
 * under the run's folder, and the run records it. A pull request the host cannot read is asked again on the next refresh, and a host that does not read findings gives none. A review round or a talk
 * session continues work that is done, and learns nothing. Every queued run, a round or a session too, also has what each merged pull request declared of its blocker's ticket recorded (A11-206), from
 * its description, which {@link recordDeclarations} says.
 * @param ctx the pool's context
 */
export async function learnFromBlockers(ctx: PoolContext): Promise<void> {
  const read = passReadersOf(ctx.codeHost);
  for (const entry of ctx.store.get().entries) {
    if (entry.phase !== "queued") continue;
    await learnFromRun(ctx, entry, read);
  }
}

async function learnFromRun(ctx: PoolContext, entry: Entry, read: PassReaders): Promise<void> {
  if (read.findings !== null && entry.review === undefined && entry.talk !== true) await learnFindings(ctx, entry, read.findings);
  await recordDeclarations(ctx, entry, read.description);
}

/**
 * Record the findings of the merged pull requests of a queued work run's blockers that it has not learned from yet.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param read the reader of merged pull requests for this pass
 */
async function learnFindings(ctx: PoolContext, entry: Entry, read: PassReader<MergedFindings>): Promise<void> {
  for (const pull of unlearned(entry)) await learnFinding({ ctx, entry, pull, read });
}

/**
 * Record what one merged pull request of a blocker found. A read or a save that fails is said, and one that gives nothing is not: either holds the run, and is asked again on the next refresh.
 * @param where the run and the merged pull request
 * @param where.ctx the pool's context
 * @param where.entry the queued run
 * @param where.pull the merged pull request the run has not learned from
 * @param where.pull.url the address of the pull request
 * @param where.pull.blocker the key of the blocker that merged it
 * @param where.read the reader of merged pull requests for this pass
 */
async function learnFinding({ ctx, entry, pull, read }: { ctx: PoolContext; entry: Entry; pull: { url: string; blocker: string }; read: PassReader<MergedFindings> }): Promise<void> {
  const { url, blocker } = pull;
  const key = entry.ticket.key;
  const learning = await attemptAsync(async () => {
    const found = await read(url);
    if (found !== null) keepFinding({ ctx, key, pull, found });
    return found !== null;
  });
  if (!learning.ok) log(`${key}: what ${blocker}'s pull request found could not be read: ${messageOf(learning.error)}`);
  if (!learning.ok || !learning.value) update(ctx, (queue) => recordFindingsUnread(queue, key, url));
}

/** Saves `found`, what the merged pull request at `url` of `blocker` found, for the run of the ticket `key`, and records on `ctx` that the run learned it. */
function keepFinding({ ctx, key, pull: { url, blocker }, found }: { ctx: PoolContext; key: string; pull: { url: string; blocker: string }; found: MergedFindings }): void {
  const learned: Learned = { key: blocker, number: found.number, title: found.title, file: saveFindings({ ctx, key, blocker, url, found }) };
  update(ctx, (queue) => recordLearned(queue, key, { url, learned }));
  log(`${key}: learns from ${blocker} (#${found.number} merged)`);
}

/**
 * The merged pull requests of a run's blockers that it has not learned from yet, each with its address and its blocker's key. PURE.
 * @param entry the queued run
 */
function unlearned(entry: Entry): { url: string; blocker: string }[] {
  const merged = (entry.blockers ?? []).flatMap(({ key, pulls }) => Object.entries(pulls).filter(([, state]) => state === "merged").map(([url]) => ({ url, blocker: key })));
  return merged.filter(({ url }) => entry.learned?.[url] === undefined);
}

/**
 * Record what each merged pull request of a queued run's blockers declared of its blocker's ticket (A11-206), once for each: a blocker whose pull request said `Partial:` has more to come, so the run waits for it
 * (`board-view/pull-status-and-notes.ts`). A pull request the code host cannot read (`null`, or a refusal) records nothing, so the run keeps waiting and the next refresh asks again. A code host that reads no bodies
 * (`read` is null) cannot say, so every merged pull request records `none`, and the run follows A11-154's rule on the pull requests' states alone.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param read the reader of merged pull requests for this pass, or null when the code host reads none
 */
async function recordDeclarations(ctx: PoolContext, entry: Entry, read: PassReader<MergedDescription> | null): Promise<void> {
  const due = undeclared(entry);
  if (read === null) recordUnreadable(ctx, entry, due);
  else for (const pull of due) await recordDeclaration({ ctx, entry, pull, read });
}

/**
 * The merged pull requests of a run's blockers whose declaration it has not recorded yet, each with its address, its blocker's key and how many pull requests that blocker links. PURE.
 * @param entry the queued run
 */
function undeclared(entry: Entry): { url: string; blocker: string; pullCount: number }[] {
  const merged = (entry.blockers ?? []).flatMap(({ key, pulls }) => Object.entries(pulls).filter(([, state]) => state === "merged").map(([url]) => ({ url, blocker: key, pullCount: Object.keys(pulls).length })));
  return merged.filter(({ url }) => entry.blockersDeclared?.[url] === undefined);
}

/** A merged pull request of a blocker whose declaration a run has not recorded: its address, its blocker's key and how many pull requests that blocker links. */
type DueDeclaration = ReturnType<typeof undeclared>[number];

/**
 * Record `none` for each of `due`, and say once that this code host reads no body, which is why.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param due the merged pull requests whose declaration is not recorded
 */
function recordUnreadable(ctx: PoolContext, entry: Entry, due: readonly DueDeclaration[]): void {
  if (due.length === 0) return;
  log(`${entry.ticket.key}: this code host cannot read a pull request's body, so ${[...new Set(due.map(({ blocker }) => blocker))].join(", ")}'s merged pull requests count as complete`);
  for (const { url } of due) update(ctx, (queue) => recordBlockerDeclared(queue, entry.ticket.key, { url, declared: { kind: "none" } }));
}

/**
 * Record what one merged pull request of a blocker declared, read through `read`. A refusal is said, and asked again on the next refresh.
 * @param where the run and the merged pull request
 * @param where.ctx the pool's context
 * @param where.entry the queued run
 * @param where.pull the merged pull request whose declaration is due
 * @param where.read the reader of merged pull requests for this pass
 */
async function recordDeclaration({ ctx, entry, pull, read }: { ctx: PoolContext; entry: Entry; pull: DueDeclaration; read: PassReader<MergedDescription> }): Promise<void> {
  const { url, blocker, pullCount } = pull;
  const recorded = await attemptAsync(async () => {
    const found = await read(url);
    if (found === null) return;
    const declared = declaredByBlockerPull(found.body, blocker, { pullCount, keywords: ctx.source.keywords ?? DEFAULT_KEYWORDS });
    update(ctx, (queue) => recordBlockerDeclared(queue, entry.ticket.key, { url, declared }));
  });
  if (!recorded.ok) log(`${entry.ticket.key}: what ${blocker}'s pull request declared could not be read, and is asked again at the next refresh: ${messageOf(recorded.error)}`);
}

/**
 * The change from the text `from` to the text `to`, noticed now.
 * @param ctx the pool's context
 * @param from the text before the change
 * @param to the text after the change
 */
const changeOf = (ctx: PoolContext, from: string, to: string): TicketChange => ({ at: ctx.now(), from, to });

/**
 * Whether this machine can write a stale plan again: it has a planner, and the tracker detaches a plan.
 * @param ctx the pool's context
 */
const canReplan = (ctx: PoolContext): boolean => ctx.settings.planner !== null && ctx.source.detachPlan !== undefined;

/** Whether the reviewer waits on the ticket's Decisions for the head `read` found: it blocked it, or asks a decision on it (HEY-82), posted or not. PURE. */
const awaitsDecisions = (read: PullRead | undefined): boolean => read?.verdict === "changes requested" || read?.verdict === "needs a decision" || read?.decision !== undefined;

/**
 * Whether a finished run holds an open pull request whose head the reviewer has blocked (A11-250) or asks a decision on (HEY-82): a change to its ticket's Decisions may answer that, so the run's copy of the text is kept current.
 * @param ctx the pool's context
 * @param entry the run
 */
const holdsBlockedPull = (ctx: PoolContext, entry: Entry): boolean =>
  entry.phase === "finished" && openPulls(entry).some(({ url }) => awaitsDecisions(ctx.pullReads.get(url)));

/**
 * Read with `read` the tickets of the watched runs of `ctx` ({@link watchedKeys}) and of every unfinished one, each following its ticket's priority (HEY-312). For the watched runs alone a changed description is acted on (A11-167): a stamped plan is
 * marked stale (and the mark goes when the planned text is back), and a live run is sent the change. A text older than the run's copy changes nothing, nor does a source that cannot give texts. Throws when the tracker cannot be asked; the next refresh asks again.
 * Read again now the await is over: a run may have started, been stopped or been planned again meanwhile.
 * @param ctx the pool's context
 * @param read reads the tickets' texts, none when the tracker cannot give them
 */
export async function followTicketTexts(ctx: PoolContext, read: TextsRead | undefined): Promise<void> {
  const { store } = ctx;
  if (read === undefined) return;
  const watched = watchedKeys(ctx);
  const texts = await textsFollowingPriorities(ctx, read, watched);
  for (const listed of store.get().entries.filter((e) => watched.includes(e.ticket.key))) {
    await followListedText(ctx, listed.ticket.key, texts.get(listed.ticket.key));
  }
}

/**
 * Follow the text of one watched run's ticket, as the queue holds the run now. A live run is told without holding the loop (A11-282), so the queue moves between two runs: each is taken as the queue holds it now.
 * The Region of a ticket whose text changed is the one the overlap hold claims for it (A11-374).
 * @param ctx the pool's context
 * @param key the ticket's key
 * @param text the ticket's text as the tracker gave it, or none when it gave none
 */
async function followListedText(ctx: PoolContext, key: string, text: TicketText | undefined): Promise<void> {
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined || text === undefined || isOlder(text.updatedAt, entry.ticket.updatedAt)) return;
  const read = ticketReadOf({ description: text.description, updatedAt: text.updatedAt }, ctx.now());
  noteRegion(ctx, entry.ticket.key, read.description);
  releaseOnDecision(ctx, entry, read);
  holdSessionDecisionsOf(ctx, entry, read);
  if (!isToldNoChange(entry)) await followRun(ctx, entry, read);
}

/** What a changed text asks of the run `entry`, as `read` reads its ticket on `ctx`'s board, by where the run is. A talk session and a planner's round are told nothing ({@link isToldNoChange}), so neither comes here. */
async function followRun(ctx: PoolContext, entry: Entry, read: TicketRead): Promise<void> {
  if (entry.phase === "queued" && entry.review !== undefined) followDecisionsOf(ctx, entry, read);
  else if (entry.phase === "queued" && !resumesStoppedSession(entry)) await followQueued(ctx, entry, read);
  else if (entry.phase === "finished") followFinished(ctx, entry, read);
  else await tellLiveRun(ctx, entry, read);
}

/**
 * The runs whose descriptions are followed: queued work runs with a stamped plan, live runs whose text is known and whose agent is not planning (A11-167), finished runs that hold a blocked pull request, whose
 * Decisions the reviewer re-reads (A11-250), finished runs with a pull request open, whose Decisions start a round when they gain lines (A11-305), talk sessions and planner's rounds on one, whose new Decisions are held (HEY-348, HEY-380), and rounds queued to answer one, which take the next free slot when they do (HEY-135).
 * @param ctx the pool's context
 */
function watchedKeys(ctx: PoolContext): string[] {
  const { store } = ctx;
  const watched = store.get().entries.filter((entry) => {
    if (isToldNoChange(entry)) return isWatchedUntold(entry);
    if (entry.review !== undefined && entry.phase === "queued") return followsDecisions(entry) || waitsOnDecision(entry);
    if (holdsBlockedPull(ctx, entry) || followsDecisions(entry) || waitsOnDecision(entry)) return true;
    if (entry.phase === "queued") return entry.plan === undefined && entry.plannedAgainst !== undefined && !resumesStoppedSession(entry) && canReplan(ctx);
    return entry.phase === "running" && entry.briefedAgainst !== undefined && !isPlanning(ctx, entry);
  });
  return [...new Set(watched.map(({ ticket }) => ticket.key))];
}

/** Whether the run `entry`, whose open session is told of no change, is watched: to hold its decisions, or, for a queued planner's round that waits on other tickets, to end that wait. PURE. */
const isWatchedUntold = (entry: Entry): boolean => holdsSessionDecisions(entry) || (entry.talk !== true && waitsOnDecision(entry));

/** Whether the queued run `entry` is held by a wait its worker declared on other tickets, and the text the worker was last given is known: a decision the ticket gains after that ends the wait (HEY-248). PURE. */
const waitsOnDecision = (entry: Entry): boolean => entry.phase === "queued" && (entry.stoppedForBlocker?.keys.length ?? 0) > 0 && entry.briefedAgainst !== undefined;

/**
 * A decision on the ticket of the run `entry`, as `read` reads it on `ctx`'s board, that the worker of a run held by a wait on other tickets has not been given ends the wait on every ticket it names (HEY-248): `briefedAgainst` is the last text the worker was given, so a decision it lacks was
 * added after the wait was declared, through `add_decision` or a hand edit in the tracker alike. The board does not judge from the wording whether the decision is about the wait: a worker that still needs the ticket declares the wait again. It writes the queue once.
 * @param ctx the pool's context
 * @param entry the run
 * @param read the ticket as it reads now
 */
function releaseOnDecision(ctx: PoolContext, entry: Entry, read: TicketRead): void {
  if (!waitsOnDecision(entry) || !asksForWork(changeApartFromRecords(entry.briefedAgainst?.description, read.description, boardRecordsOf(ctx.store.get(), entry.ticket.key)))) return;
  update(ctx, (queue) => releaseWait(queue, { key: entry.ticket.key, blockers: null, by: "decision", now: ctx.now() }));
  log(`${entry.ticket.key}: a decision was added to its ticket after its worker declared a wait on ${entry.stoppedForBlocker?.keys.join(", ")}, so the run no longer waits on ${entry.stoppedForBlocker?.keys.length === 1 ? "it" : "them"} and starts with its own session`);
}

/**
 * A finished run's ticket was read: a decision it gained starts a round (A11-305), and a run that holds a blocked pull request keeps its copy of the text current for the reviewer (A11-250).
 * @param ctx the pool's context
 * @param entry the finished run
 * @param read the ticket as it reads now
 */
function followFinished(ctx: PoolContext, entry: Entry, read: TicketRead): void {
  followDecisionsOf(ctx, entry, read);
  if (holdsBlockedPull(ctx, entry)) readHeldText(ctx, entry, read);
}

/**
 * Move a finished run's copy of its ticket's description on to what the ticket says now (A11-250), for the reviewer's next brief. Nothing is written when the text is the one it holds.
 * @param ctx the pool's context
 * @param entry the finished run
 * @param read the ticket as it reads now
 */
function readHeldText(ctx: PoolContext, entry: Entry, read: TicketRead): void {
  if (entry.ticket.description !== read.description) update(ctx, (queue) => ticketTextRead(queue, entry.ticket.key, read));
}

/**
 * Follow a queued work run's ticket text: mark its plan stale, and re-plan it now when a repository holds it (HEY-211). A held run never starts, so `replanStale` at its start would never reach it, and the re-plan is what drops
 * the moved repository from its plan, for the run `entry` as `read` reads its ticket on `ctx`'s board. An unheld run is planned again at its start, and a run filed on another board is not planned here. A re-plan that fails is said and tried again at the next refresh.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param read the ticket as it reads now
 */
async function followQueued(ctx: PoolContext, entry: Entry, read: TicketRead): Promise<void> {
  markStale(ctx, entry, read);
  const now = ctx.store.get();
  const current = now.entries.find((e) => e.ticket.key === entry.ticket.key);
  if (current === undefined || !isHeldWorkHere(current, now)) return;
  const replanned = await attemptAsync(() => replanStale(ctx, current, { ...current.ticket, description: read.description }));
  if (!replanned.ok) log(`${current.ticket.key}: its stale plan could not be planned again while its repository is held, and is tried again at the next refresh: ${messageOf(replanned.error)}`);
}

/** Whether `entry` is a work run here that a repository holds on `queue`: not a planning run, and not one filed on another board, which is planned there. PURE. */
const isHeldWorkHere = (entry: Entry, queue: Queue): boolean => entry.plan === undefined && entry.refiled === undefined && heldRepoOf(entry, queue) !== undefined;

/**
 * Mark a queued run's plan stale when the ticket no longer has the description it was stamped with, and clear the mark when it has it again. The mark shows the ticket as it is now: a second edit moves it on, and the text the plan was written against comes back, it goes.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param read the ticket as it reads now
 */
function markStale(ctx: PoolContext, entry: Entry, read: TicketRead): void {
  const stamp = entry.plannedAgainst;
  if (stamp === undefined || entry.plan !== undefined) return;
  const stale = descriptionStale(entry, read.description, boardRecordsOf(ctx.store.get(), entry.ticket.key));
  const shown = entry.ticketChange;
  if (stale ? shown !== undefined && descriptionHash(shown.to) === read.hash : shown === undefined) return;
  update(ctx, (queue) => markTicketChanged(queue, entry.ticket.key, stale ? changeOf(ctx, stamp.description, read.description) : undefined));
}

/**
 * Whether a worker is at work: its run is running, and its agent waits on no dialog. PURE.
 * @param entry the run
 */
const atWork = (entry: Entry): boolean => entry.phase === "running" && entry.waiting !== true;

/**
 * Whether a live run is told now: its worker is at work, and a change is not already on its way to it.
 * @param ctx the pool's context
 * @param entry the run
 */
const isToldNow = (ctx: PoolContext, entry: Entry): boolean => atWork(entry) && !ctx.telling.has(entry.ticket.key);

/**
 * Send a change in a live run's ticket to its worker (A11-167): the new text and the lines that differ are written to a file beside its brief, and the agent is prompted through herdr to read it. The change is
 * recorded once the prompt has gone, and the run is then briefed against the new text; a prompt herdr refuses is said, and tried again on the next refresh.
 * @param ctx the pool's context
 * @param entry the live run
 * @param read the ticket as it reads now
 */
async function tellLiveRun(ctx: PoolContext, entry: Entry, read: TicketRead): Promise<void> {
  const { telling } = ctx;
  const before = entry.briefedAgainst;
  if (before === undefined || isSameApartFromRecords(before.description, read.description, boardRecordsOf(ctx.store.get(), entry.ticket.key)) || !isToldNow(ctx, entry)) return;
  telling.add(entry.ticket.key);
  const told = await attemptAsync(() => promptChange({ ctx, entry, before, read }));
  if (!told.ok) log(`${entry.ticket.key} could not be told its ticket changed: ${herdrRefusal(told.error)}`);
  telling.delete(entry.ticket.key);
}

async function promptChange({ ctx, entry, before, read }: { ctx: PoolContext; entry: Entry; before: TicketRead; read: TicketRead }): Promise<void> {
  const { herdrCall, settings } = ctx;
  const place = runPlace(ctx, entry);
  const path = join(place.dir, `ticket-changed-${(entry.ticketChanges?.length ?? 0) + 1}.md`);
  writeFileSync(path, changeFile(before, read, boardRecordsOf(ctx.store.get(), entry.ticket.key)));
  await herdrCall(["--session", settings.herdrSession, "agent", "prompt", await agentTargetAsync(ctx, place), changeMessage(path)], HERDR_CALL_MS);
  update(ctx, (queue) => recordTicketChange(queue, entry.ticket.key, { change: changeOf(ctx, before.description, read.description), read }));
}

/**
 * The file a live run is told of a change in: the new description, when it was last updated, and the lines that differ. PURE.
 * @param from the text the worker was briefed with
 * @param to the ticket as it reads now
 * @param records the board's own entries, which the lines that differ leave out
 */
function changeFile(from: TicketRead, to: TicketRead, records: readonly string[]): string {
  const updated = to.updatedAt === null ? "" : `The ticket was last updated ${to.updatedAt}.\n\n`;
  return `# The ticket changed

${updated}These lines of the description differ from the text you were briefed with:

${diffText(withoutBoardRecords(from.description, records), withoutBoardRecords(to.description, records))}

## The description now

${to.description.trim() || "(no description)"}
`;
}

/**
 * The message a live worker is sent when its ticket changed: short, naming the file that holds the new text and the lines that differ.
 * @param path the file that holds the new text and the lines that differ
 */
function changeMessage(path: string): string {
  return `the ticket's description changed while you work; read ${path}, carry on against the new text, and say in your next outcome what the change meant for your work`;
}

/**
 * Re-plan a queued work run before it starts, when its plan was stamped with a description the ticket no longer has, or a blocker's findings reached it after the plan was written (A11-167). The stale plan and
 * the files its stamp lists are copied for the planner and detached from the ticket, and the run becomes a planning run on the model and effort it was first planned with. Returns the run as it is now, or the same
 * entry when its plan stands (no stamp, no planner or no way to detach a plan). A run with no recorded choice is planned on its own model and effort. Throws when the plan cannot be copied or detached: the
 * start fails, and a retry asks again.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param fresh the ticket as it reads now
 */
export async function replanStale(ctx: PoolContext, entry: Entry, fresh: Ticket): Promise<Entry> {
  const { store } = ctx;
  const stamp = entry.plannedAgainst;
  const why = canReplan(ctx) ? staleReason(entry, fresh, boardRecordsOf(store.get(), entry.ticket.key)) : null;
  if (stamp === undefined || why === null) return entry;
  const copies = await copyAndDetachPlan(ctx, entry, stamp);
  const change = why === "description" ? changeOf(ctx, stamp.description, fresh.description) : undefined;
  update(ctx, (queue) => replan(queue, entry.ticket.key, { plan: entry.plannedWith ?? { model: entry.model, effort: entry.effort }, previous: copies, change, now: ctx.now() }));
  log(`${entry.ticket.key}: its plan is stale (${why === "description" ? "the ticket changed since it was written" : "a blocker's findings reached it after it was written"}), so it is planned again before it starts`);
  return store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry;
}

async function copyAndDetachPlan(ctx: PoolContext, entry: Entry, stamp: PlannedAgainst): Promise<string[]> {
  try {
    const copies = await copyThenDetach(ctx, entry, stamp);
    return copies;
  } catch (err) {
    throw new Error(`its stale plan could not be written again: ${messageOf(err)}`);
  }
}

/**
 * The file that carries the stamp goes last, so an attempt cut off part way leaves the stamp and the next start plans again.
 * @param ctx the pool's context
 * @param entry the queued run
 * @param stamp the plan's stamp, which lists the files the plan was attached as
 */
async function copyThenDetach(ctx: PoolContext, entry: Entry, stamp: PlannedAgainst): Promise<string[]> {
  const { settings, source } = ctx;
  const copies = await copyPreviousPlan(ctx, entry.ticket, stamp.files);
  const isPlan = (title: string): boolean => settings.plan !== null && new RegExp(settings.plan).test(title);
  await source.detachPlan!(entry.ticket.key, [...stamp.files.filter((title) => !isPlan(title)), ...stamp.files.filter(isPlan)]);
  return copies;
}

/**
 * Why a queued run's stamped plan must be written again against `fresh`, or null when it holds: the description changed, or a blocker's findings reached the run after the plan was written. The board's own entries (`records`) make no plan stale. PURE.
 * A run the board stopped while it worked resumes its own session; its worker was told of a change as it happened (A11-169), and reads its blockers' work in its brief (A11-272).
 * @param entry the queued run
 * @param fresh the ticket as it reads now
 */
function staleReason(entry: Entry, fresh: Ticket, records: readonly string[]): "description" | "findings" | null {
  if (entry.plannedAgainst === undefined || resumesStoppedSession(entry)) return null;
  if (descriptionStale(entry, fresh.description, records)) return "description";
  return unnamedFindings(entry).length > 0 ? "findings" : null;
}

/**
 * Whether the description `now` makes the plan stamped on `entry` stale: it is not the text the plan was written against, and the change is not one the run goes on through (HEY-248). A run with a merged plan step keeps its plan when only its
 * Decisions changed and none of the new ones starts with `Re-plan`: its brief carries the whole ticket and says a decision overrides the plan, so it starts its next step on the plan it has. A run with no merged step is planned again on any change, but a recorded Start anyway (HEY-297).
 * One predicate for the stale mark and the re-plan, so a card never says a plan is stale when it will not be planned again. The board's own entries (`records`) make no plan stale. PURE.
 */
function descriptionStale(entry: Entry, now: string, records: readonly string[]): boolean {
  const stamp = entry.plannedAgainst;
  if (stamp === undefined || stamp.hash === descriptionHash(now) || isSameApartFromRecords(stamp.description, now, records)) return false;
  const mergedSteps = entry.steps?.length ?? 0;
  const onlyDecisions = withoutDecisions(withoutBoardRecords(stamp.description, records)) === withoutDecisions(withoutBoardRecords(now, records));
  return !(onlyDecisions && keepsPlan(changeApartFromRecords(stamp.description, now, records), mergedSteps));
}

/**
 * The plan files of `ticket` the stale stamp lists, copied into the run's `previous-plan` folder under the names they were attached as. Returns the copies.
 * @param ctx the pool's context
 * @param ticket the ticket whose plan files are copied
 * @param titles the titles of the plan files the stamp lists
 */
async function copyPreviousPlan(ctx: PoolContext, ticket: Ticket, titles: readonly string[]): Promise<string[]> {
  const downloaded = await planFiles(ctx, ticket);
  const dir = join(ticketDir(ctx.settings, ticket.key), PREVIOUS_PLAN_DIR);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return downloaded.filter((path) => titles.includes(titleOfDownload(path))).map((path) => {
    const copy = join(dir, titleOfDownload(path));
    copyFileSync(path, copy);
    return copy;
  });
}
