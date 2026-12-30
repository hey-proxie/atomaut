// @ts-check
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { personsDecisionLanded } from "../auto-answers/person-decision.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { boardRecordsOf, changeApartFromRecords } from "../decisions/board-records.ts";
import { isAskingForWork, isLinksOnly } from "../decisions/decisions-change.ts";
import { DECISIONS_ROUND_FILE } from "../decisions/decisions-files.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { update } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { clearDecisionsPending, decisionsRound, doesAwaitDecisionsPlace, holdSessionDecision, isPlannersRound } from "../queue/rounds/queue-decisions.ts";
import { ticketTextRead } from "../queue/ticket-reads/queue-held-text.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { DecisionsMarkSource } from "./pool-decisions-change.types.ts";

/**
 * Whether the board follows the Decisions of a run, one that is finished or a round queued to answer it ({@link doesAwaitDecisionsPlace}): a pull request of its ticket is open, the tracker has not settled the ticket, it is no talk session, and the text it was
 * briefed with is known, which is what a change is told from. A run that ended before the board kept that text has nothing to compare, and the tracker is not asked about it. PURE.
 * @param entry the run and its ticket
 */
export const doesFollowDecisions = (entry: Entry): boolean =>
  (entry.phase === "finished" || doesAwaitDecisionsPlace(entry)) && entry.talk !== true && entry.briefedAgainst !== undefined && openPulls(entry).length > 0 && !SETTLED.has(entry.trackerState ?? "");

/**
 * Whether no change of the Decisions is ever told to the run as it is now: it is a talk session, or a planner's round, queued or under way, whose agent changes no code (HEY-195, HEY-380). PURE.
 * @param entry the run
 */
export const isToldNoChange = (entry: Entry): boolean => entry.talk === true || (entry.phase !== "finished" && isPlannersRound(entry));

/**
 * Whether a decision added now is one the run cannot get a round for because its session is open: it is at work, in a talk session or on a planner's round ({@link isToldNoChange}), a pull request of its ticket is open, the tracker has not settled the ticket, and the text it was
 * briefed with is known. PURE.
 * @param entry the run and its ticket
 */
export const doesHoldSessionDecisions = (entry: Entry): boolean =>
  (entry.phase === "running" || isToldNoChange(entry)) && entry.briefedAgainst !== undefined && openPulls(entry).length > 0 && !SETTLED.has(entry.trackerState ?? "");

/**
 * Hold a change of the Decisions of a run whose session is open ({@link doesHoldSessionDecisions}), so that a merge before the session ends is listed (HEY-348), and clear the hold when the change is taken back. A run that was told of a
 * change is briefed with the new text, so the same text read again says nothing; a talk session or a planner's round is told nothing ({@link isToldNoChange}), so there it means the change is gone. A change that only records links ({@link isLinksOnly}) is read as no change, so a link
 * added while a worker runs clears no held decision.
 * A merge is recorded only once the run is finished, ahead of the texts: one that finished with its pull request still open has the hold cleared, or gets a round, by {@link followDecisionsOf}.
 * @param context the pool's context, for the queue and the clock
 * @param entry the run and its ticket
 * @param read the ticket's text as the tracker has it now
 */
export function holdSessionDecisionsOf(context: PoolContext, entry: Entry, read: TicketRead): void {
  if (entry.briefedAgainst === undefined || !doesHoldSessionDecisions(entry)) return;
  const change = changeApartFromRecords(entry.briefedAgainst.description, read.description, boardRecordsOf(context.store.get(), entry.ticket.key));
  const isNothingToSay = change === null || isLinksOnly(change);
  if (isNothingToSay && !isToldNoChange(entry)) return;
  if (isAskingForWork(change)) update(context, (queue) => holdSessionDecision(queue, entry.ticket.key, { added: change.added, now: context.now() }));
  else update(context, (queue) => clearDecisionsPending(queue, entry.ticket.key, context.now()));
}

/**
 * Start the round a change of the Decisions asks for. The run was briefed with a text of its ticket (`briefedAgainst`); when the ticket's Decisions now hold lines that text did not, the board queues a review round that answers them, or moves up the one already waiting, with no one pressing
 * Respond. A run with no record of what it was briefed with has nothing to compare, and is left alone, and its rounds' briefs name no change either. A ticket whose Decisions read as the run was briefed with again loses the
 * mark of an unanswered change, and a held decision is logged as cleared.
 * @param context the pool's context, for the queue and the clock
 * @param entry the run and its ticket
 * @param read the ticket's text as the tracker has it now
 */
export function followDecisionsOf(context: PoolContext, entry: Entry, read: TicketRead): void {
  noteOfPerson(context, entry, read);
  if (entry.briefedAgainst === undefined || !doesFollowDecisions(entry)) return;
  const change = changeApartFromRecords(entry.briefedAgainst.description, read.description, boardRecordsOf(context.store.get(), entry.ticket.key));
  if (isAskingForWork(change)) update(context, (queue) => decisionsRound(queue, entry.ticket.key, { added: change.added, now: context.now() }));
  else update(context, (queue) => clearDecisionsPending(queue, entry.ticket.key, context.now()));
}

/** Record what a person's decision, now that the board reads it as `read` on the run `entry`, does to the answerer's records in the pool `context` ({@link personsDecisionLanded}), before a round takes the card's note away. */
function noteOfPerson(context: PoolContext, entry: Entry, read: TicketRead): void {
  const before = (entry.briefedAgainst ?? entry.ticket).description;
  const next = personsDecisionLanded(context.store.get(), entry.ticket.key, { before, after: read.description, now: context.now() });
  if (next !== context.store.get()) update(context, () => next);
}

/**
 * `queue` once the board itself has written a decision into the ticket `written` (HEY-207): its run's copy of the ticket moves on, and the round that answers the decision is queued in the same write, at `now`. A copy moved
 * with no round queued would let the reviewer sweep re-review a head the worker is about to change. PURE.
 */
export function decisionLanded(queue: Queue, written: Pick<Ticket, "key" | "description" | "updatedAt">, now: number): Queue {
  const known = queue.entries.find(({ ticket }) => ticket.key === written.key);
  const answered = known === undefined ? queue : personsDecisionLanded(queue, written.key, { before: (known.briefedAgainst ?? known.ticket).description, after: written.description, now });
  const moved = ticketTextRead(answered, written.key, { description: written.description, updatedAt: written.updatedAt ?? null });
  const entry = moved.entries.find(({ ticket }) => ticket.key === written.key);
  if (entry?.briefedAgainst === undefined || !doesFollowDecisions(entry)) return moved;
  const change = changeApartFromRecords(entry.briefedAgainst.description, written.description, entry.boardRecords);
  return isAskingForWork(change) ? decisionsRound(moved, written.key, { added: change.added, now }) : moved;
}

/**
 * Leave beside a review round's outcome file the lines of the Decisions its brief opens with and the head each pull request has now, for the Stop hook to judge a `reviewed` by. A round whose brief names no change leaves
 * none (`clearRunDirectory` removed the last run's), and so does a change that only takes lines out. A pull request the code host cannot read is recorded with no head, and the hook then allows the stop out loud.
 * The Stop hook compares these heads with the pull requests later, so they are read afresh, not as the sweep read them.
 * @param context the pool's context, for the code host
 * @param entry the run whose open pull requests are read
 * @param given the run's directory and the ticket's texts
 * @param given.dir the run's directory, where the outcome file is written
 * @param given.text the ticket's text the run was briefed with (`briefed`) and the text now (`read`)
 */
export async function writeDecisionsMark(context: PoolContext, entry: Entry, given: DecisionsMarkSource): Promise<void> {
  const { dir, text } = given;
  const { briefed, read } = text;
  const change = briefed === undefined ? null : changeApartFromRecords(briefed.description, read.description, boardRecordsOf(context.store.get(), entry.ticket.key));
  if (!isAskingForWork(change)) return;
  const heads = Object.fromEntries(await Promise.all(openPulls(entry).map(async ({ url }) => { const review = await context.codeHost.readReviewState(url, { fresh: true }); return [url, review?.head ?? null] as const; })));
  writeFileSync(join(dir, DECISIONS_ROUND_FILE), `${JSON.stringify({ added: change.added, heads })}\n`);
}
