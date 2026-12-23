// @ts-check
// module: the round that answers the Decisions a run's ticket gained, and the mark left while none has started (A11-305) -- PURE
//
// A DECISION A PERSON ADDS WHILE A RUN'S PULL REQUESTS ARE OPEN IS WORK FOR THEM, WHETHER OR NOT ANYONE PRESSES RESPOND. The pool reads the ticket's text for every finished run with an open pull request (`followTicketTexts`); when its Decisions gain lines the
// run was not briefed with, it queues a review round that resumes the worker, and the round's brief opens with them. The round takes the next free slot (HEY-135, `queue-decisions-place.ts`), and counts toward no cap: a person wrote the change, and the cap is for review findings.
// A run Respond could not act on, one whose workspace is open, and one that ended on draft pull requests (which a person approves, and whose round then opens with the same lines) is not given a round; it is marked, so the first-merge-flow card does not call a pull request that is about to change a pull request for a person to merge.
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import type { TicketRead } from "../ticket-read.ts";
import { isCapPlanner } from "./queue-cap.ts";
import { withDecisionsRound } from "./queue-decisions-place.ts";
import { find, replace, reviewRound, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { respondRefusal } from "./queue-respond-refusal.ts";
import { isQueuedRound } from "./queue-round-pulls.ts";
import { logEvent, shortReason } from "./run-log.ts";

/** Whether two lists hold the same lines. PURE. */
const sameLines = (a: readonly string[] | undefined, b: readonly string[]): boolean => a !== undefined && a.length === b.length && a.every((line, at) => line === b[at]);

/**
 * Whether `entry` is a round already queued to answer feedback or a Respond, and not yet in a Decisions round's place (HEY-135): its brief opens with a change of the Decisions, so it is the round that answers one. A round a person approved drafts for is
 * not one: a draft cannot merge, and its brief is the one that marks it ready. Nor is a planner's round, at the round cap or for a stand-off, whose brief does not show the change. PURE.
 */
export const awaitsDecisionsPlace = (entry: Entry): boolean => isQueuedRound(entry) && entry.decisions !== true && isAnsweringWorkerRound(entry);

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
 * The ticket's Decisions gained `added` lines the run was not briefed with. A finished run's ticket goes back on the queue, ahead of the queued runs, as a review round that resumes the same worker and answers them (A11-305). The round keeps the run's
 * count of the board's own rounds as it is. A round already waiting ({@link awaitsDecisionsPlace}) becomes a Decisions round and moves there. A run the board cannot start a round for (see {@link roundRefusal}) is marked with the lines instead, which the
 * first-merge-flow card reads. PURE.
 */
export function decisionsRound(queue: Queue, key: string, added: readonly string[], now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined) return queue;
  if (awaitsDecisionsPlace(entry)) return { ...queue, entries: withDecisionsRound(queue.entries, { ...entry, decisions: true, decisionsAsked: shortReason(added[0] ?? "") ?? "" }) };
  if (entry.phase !== "finished") return queue;
  if (roundRefusal(entry, key) !== null) return replace(queue, key, (e) => (sameLines(e.decisionsPending?.added, added) ? e : { ...e, decisionsPending: { at: e.decisionsPending?.at ?? now, added } }));
  const round: Entry = { ...reviewRound(entry, openPulls(entry), now), decisions: true, ...(entry.rounds === undefined ? {} : { rounds: entry.rounds }) };
  const queued = { ...queue, entries: withDecisionsRound(queue.entries, round) };
  return logEvent(queued, key, now, { kind: "round", cause: "decisions", reason: shortReason(added[0] ?? "") });
}

/** Why the board starts no round for `entry` on a change of the Decisions, or null when it may: Respond could not act on it, its workspace is open, or it waits for a person to approve its drafts. PURE. */
function roundRefusal(entry: Entry | undefined, key: string): string | null {
  const refusal = respondRefusal(key, entry, []);
  if (refusal !== null || entry === undefined) return refusal ?? `${key} is not on the board`;
  if (isParked(entry)) return `${key}'s workspace is open`;
  return entry.outcome?.kind === "draft-pr" ? `${key}'s pull requests are drafts a person approves` : null;
}

/** The mark of a change of the Decisions no round has answered goes: the ticket reads as the run was briefed with again, or the run is no longer finished (A11-305). */
export function clearDecisionsPending(queue: Queue, key: string): Queue {
  return find(queue, key)?.decisionsPending === undefined ? queue : replace(queue, key, ({ decisionsPending: _cleared, ...rest }) => rest);
}
