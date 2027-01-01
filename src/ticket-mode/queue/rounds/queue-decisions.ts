// @ts-check
import { isCompletedWithPartialOpen } from "../../board-view/pull-requests/pull-settled.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import type { TicketRead } from "../../ticket-source/ticket-read.types.ts";
import { respondRefusal } from "../person-actions/queue-respond-refusal.ts";
import { type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { reviewRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { logEvent, logOf, shortReason } from "../run-log.ts";
import { heldDecisionsOf } from "./held-decisions.ts";
import { isCapPlanner } from "./queue-cap.ts";
import type { DecisionsAddedAt, HeldAddedDecisions } from "./queue-decisions.types.ts";
import { withDecisionsRound } from "./queue-decisions-place.ts";
import { isQueuedRound } from "./queue-round-pulls.ts";
import { scopedRound, scopeWithDecisions } from "./round-scope.ts";

/**
 * Whether two lists hold the same lines. PURE.
 *
 * @param a the lines a mark holds, or undefined for none
 * @param b the lines to compare it with
 */
const isSameLines = (a: readonly string[] | undefined, b: readonly string[]): boolean => a !== undefined && a.length === b.length && a.every((line, at) => line === b[at]);

/**
 * Whether `entry` is a round already queued to answer feedback or a Respond, and not yet in a Decisions round's place (HEY-135): its brief opens with a change of the Decisions, so it is the round that answers one. A round a person approved drafts for is
 * not one: a draft cannot merge, and its brief is the one that marks it ready. Nor is a planner's round, at the round cap or for a stand-off, whose brief does not show the change. PURE.
 */
export const doesAwaitDecisionsPlace = (entry: Entry): boolean => isQueuedRound(entry) && entry.decisions !== true && isAnsweringWorkerRound(entry);

/**
 * Whether `entry` is a planner's round, at the round cap or for a stand-off: its brief does not answer a change of the Decisions and its agent changes no code, so it never counts as briefing the worker (HEY-195). The worker round after it
 * opens with any change. PURE.
 */
export const isPlannersRound = (entry: Entry): boolean => isCapPlanner(entry) || (entry.standoff?.stage === "planner" && entry.review !== undefined);

/**
 * The text of its ticket the author of the run `entry`'s plan read (HEY-253): a planner's round's own read, and any other run's briefing. A planner's round with no read of its own, started before the board kept it, falls back to the briefing. PURE.
 */
export const planReadOf = (entry: Entry): TicketRead | undefined => (isPlannersRound(entry) ? entry.plannerRead ?? entry.briefedAgainst : entry.briefedAgainst);

/** Whether the round `entry` is a worker's, answering feedback or a Respond. PURE. */
const isAnsweringWorkerRound = (entry: Entry): boolean => (entry.feedback !== undefined || entry.asked === true) && !isPlannersRound(entry);

/**
 * The ticket's Decisions gained `added` lines the run was not briefed with. A finished run's ticket goes back on the queue, ahead of the queued runs, as a review round that resumes the same worker and answers them. The round keeps the run's
 * count of the board's own rounds as it is. A round already waiting ({@link doesAwaitDecisionsPlace}) becomes a Decisions round and moves there. A run the board cannot start a round for (see {@link roundRefusal}) is marked with the lines instead, which the
 * first-merge-flow card reads, and its log says the decision is held, which the dropped-rounds source lists once a pull request merges (HEY-348). PURE.
 *
 * A decision a person adds while a run's pull requests are open is work for them, whether or not anyone presses Respond. The round counts toward no cap, since a person wrote the change and the cap is for review findings; the mark keeps the first-merge-flow card from calling a pull request for a person to merge while it is about to change.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run whose ticket gained Decisions
 * @param options the Decisions lines the run was not briefed with, and the board's clock
 * @param options.added the Decisions lines the run was not briefed with
 * @param options.now the board's clock, in milliseconds
 */
export function decisionsRound(queue: Queue, key: string, { added, now }: DecisionsAddedAt): Queue {
  const entry = find(queue, key);
  if (entry === undefined) return queue;
  if (doesAwaitDecisionsPlace(entry)) return { ...queue, entries: withDecisionsRound(queue.entries, { ...scopeWithDecisions(entry, added.join("\n")), decisions: true, decisionsAsked: shortReason(added[0] ?? "") ?? "" }) };
  if (entry.phase !== "finished") return queue;
  const why = roundRefusal(entry, key);
  if (why !== null) return holdDecision(queue, key, { added, why, now });
  const round: Entry = scopedRound({ ...reviewRound(entry, openPulls(entry), now), decisions: true, ...(entry.rounds !== undefined && { rounds: entry.rounds }) }, entry, added.join("\n"));
  const queued = { ...queue, entries: withDecisionsRound(queue.entries, round) };
  return logEvent(queued, key, { at: now, body: { kind: "round", cause: "decisions", reason: shortReason(added[0] ?? "") } });
}

/**
 * {@link decisionsRound} of a run that is at work, in a talk session or on a planner's round, which no round may interrupt: the lines are held, so that a pull request merging before the run ends does not lose them (HEY-348). PURE.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run
 * @param options the Decisions lines the run was not briefed with, and the board's clock
 * @param options.added the Decisions lines the run was not briefed with
 * @param options.now the board's clock, in milliseconds
 */
export function holdSessionDecision(queue: Queue, key: string, { added, now }: Readonly<DecisionsAddedAt>): Queue {
  const reason = sessionHoldReason(find(queue, key));
  return holdDecision(queue, key, { added, why: reason ?? "its run was at work", now, ...(reason === null && { atWork: true as const }) });
}

/** Why a session that is told of no change holds one, or null when the run `entry` is a worker's at work. PURE. */
function sessionHoldReason(entry: Entry | undefined): string | null {
  if (entry?.talk === true) return "a talk session was open on its run";
  return entry !== undefined && isPlannersRound(entry) ? "a planner's round was open on its run" : null;
}

/**
 * `queue` with the run of `key` marked with the lines no round could start for, and with its log saying so once for each first added line. `queue` itself when neither changes. PURE.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run
 * @param held the lines, why no round started, whether the run is at work, and the board's clock
 * @param held.added the Decisions lines the run was not briefed with
 * @param held.why why the board starts no round
 * @param held.atWork whether the run is at work
 * @param held.now the board's clock, in milliseconds
 */
function holdDecision(queue: Queue, key: string, { added, why, atWork, now }: HeldAddedDecisions): Queue {
  const marked = isSameLines(find(queue, key)?.decisionsPending?.added, added) ? queue : replace(queue, key, (entry) => ({ ...entry, decisionsPending: { at: entry.decisionsPending?.at ?? now, added } }));
  const reason = shortReason(added[0] ?? "");
  const { open } = heldDecisionsOf(logOf(marked, key));
  return open !== null && open.reason === reason ? marked : logEvent(marked, key, { at: now, body: { kind: "decision-held", step: "held", reason, why, ...(atWork !== undefined && { atWork }) } });
}

/**
 * Why the board starts no round for `entry` on a change of the Decisions, or null when it may: Respond could not act on it, its ticket is Completed (only a person's Respond passes over that), its workspace is open, or it waits for a person to approve its drafts. PURE.
 *
 * @param entry the run's entry on the queue, or undefined when the run is not on the board
 * @param key the ticket key of the run
 */
function roundRefusal(entry: Entry | undefined, key: string): string | null {
  const refusal = respondRefusal(key, entry, []);
  if (refusal !== null || entry === undefined) return refusal ?? `${key} is not on the board`;
  if (isCompletedWithPartialOpen(entry)) return `${key}'s ticket is completed in the tracker`;
  if (isParked(entry)) return `${key}'s workspace is open`;
  return entry.outcome?.kind === "draft-pr" ? `${key}'s pull requests are drafts a person approves` : null;
}

/**
 * The mark of a change of the Decisions no round has answered goes: the ticket reads as the run was briefed with again. A held decision the log still has open is logged as cleared. `queue` itself when there is neither.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run whose mark goes
 * @param now the board's clock, in milliseconds
 */
export function clearDecisionsPending(queue: Queue, key: string, now: number): Queue {
  const unmarked = find(queue, key)?.decisionsPending === undefined ? queue : replace(queue, key, ({ decisionsPending: _cleared, ...rest }) => rest);
  return heldDecisionsOf(logOf(queue, key)).open === null ? unmarked : logEvent(unmarked, key, { at: now, body: { kind: "decision-held", step: "cleared" } });
}
