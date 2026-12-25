// @ts-check
/**
 * The round cap is not on the escalation list: a run at its cap goes to the planner, and a person is reached only by a `needs-human` outcome that names an item of that list.
 */
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { workStatus } from "../board-view/pull-status-and-notes.ts";
import { awaitsNextPass } from "../board-view/plan-steps.ts";
import { awaitsDeclaration } from "../board-view/declaration-wait.ts";
import { find, replace, reviewRound, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "./run-log.ts";
import type { ConflictOn } from "./queue-conflict-rounds.ts";
import type { Finding } from "./queue-finding-rounds.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** What the planner decided about a run at the round cap (A11-343): `round` records a Decision (`reason`, in words) and starts one more round with it; `waiting` marks the run as waiting on the ticket `ticket`. */
export type CapDecision = Readonly<{ decision: "round"; reason: string } | { decision: "waiting"; ticket: string; reason: string }>;

/** Set on the review round that starts as the planner for a run at its cap (A11-343): the feedback that reached the cap, which the planner decides on and the worker's round answers after it. The planner reads the rounds, the ticket's Decisions and the open blockers before it decides. */
export type CapRound = Readonly<{ latest: string }>;

/** Set on a finished run that waits on another ticket (A11-343): the ticket, why, and when the board marked it. The run reads Waiting, and a round starts when the ticket's pull request merges. */
export type TicketWait = Readonly<{ key: string; reason: string; since: number }>;

/**
 * How the board answers a trigger for a round (A11-343). A watched run that used up its rounds goes to the cap round's deciding agent ({@link capPlannerRound}), which is not a person, on every machine, with or without a configured planner (A11-495). `uncounted`: the feedback answers nothing but a check that the
 * ticket's Decisions call unrelated or that the board already reran and found red again, so the round is not one of the board's own and the cap does not apply to it. `conflictOnly` (A11-374): the feedback answers nothing but these pull requests' conflicts with their base, which
 * is no review, so the round counts toward no cap unless the base has not moved since the last one (`conflictRoundLeft`). `findings` (HEY-83): the reviewer's blocks the feedback asks the worker to answer; a finding that has had its rounds hands the run to a person instead. `stateOnly` (HEY-305): the feedback is nobody's words, only states a merge settles.
 */
export type RoundOptions = Readonly<{ uncounted?: boolean; conflictOnly?: ConflictOn; findings?: readonly Finding[]; stateOnly?: boolean }>;

/** The most times the board asks the planner about one run at its round cap and lets it start one more round (A11-343): past it the planner may only mark the run as waiting on a ticket, or escalate. */
export const MAX_CAP_PLANS = 3;

/** The ticket keys the board reads: a team prefix, a dash and a number. */
const TICKET_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

/**
 * Whether `text` names a ticket as the tracker keys one. PURE.
 * @param text the text to test
 */
export const isTicketKey = (text: string): boolean => TICKET_KEY.test(text);

/**
 * Whether `entry` is the planner's round at the round cap: a review round that starts as the planner. PURE.
 * @param entry the run to test
 */
export const isCapPlanner = (entry: Entry): boolean => entry.capRound !== undefined && entry.review !== undefined;

/**
 * `queue` with `round` at its end, in place of the run's entry: a round goes to the back of the queue. PURE.
 * @param queue the queue the round goes into
 * @param round the run's round, which replaces its entry
 */
const queuedLast = (queue: Queue, round: Entry): Queue => ({ ...queue, entries: [...queue.entries.filter((each) => each.ticket.key !== round.ticket.key), round] });

/**
 * A finished run at its cap is routed to the planner (A11-343): a review round of the same pull requests that carries the feedback that reached the cap, counts toward no cap (`rounds` is carried as it is), and starts as the planner and not as the
 * worker resumed. The run's log says so, and no Needs-you note is written. PURE.
 * @param queue the queue the run is in
 * @param entry the finished run at its cap
 * @param options the feedback that reached the cap, and the time of the routing
 * @param options.feedback the feedback that reached the cap
 * @param options.now the time of the routing
 */
export function capPlannerRound(queue: Queue, entry: Entry, { feedback, now }: { feedback: string; now: number }): Queue {
  const round: Entry = { ...reviewRound(entry, openPulls(entry), now), feedback, rounds: entry.rounds ?? 0, capRound: { latest: feedback }, capPlans: (entry.capPlans ?? 0) + 1 };
  return logEvent(queuedLast(queue, round), entry.ticket.key, { at: now, body: { kind: "round", cause: "cap-planner", reason: shortReason(feedback) } });
}

/**
 * The feedback of the worker's round that follows the planner's decision: what reached the cap, then what the planner decided. PURE.
 * @param latest the feedback that reached the cap
 * @param reason the planner's Decision, in words
 */
const afterDecision = (latest: string, reason: string): string =>
  `${latest}\n\nThe board's own rounds for this run had run out, so the planner decided before this round. It recorded this Decision:\n\n${reason.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}\n\nAnswer the feedback above with that Decision.`;

/**
 * The planner's round for a run at its cap ended having decided (A11-343), and the run has finished. `round`: the run goes back on the queue as one more round of the worker, which carries the feedback and the Decision, and counts toward no cap.
 * `waiting`: the run is marked as waiting on the ticket the planner named. Either way the planner's round is over. A run that is not the planner's round at its cap is left alone. The worker's round it starts counts toward no cap, as a stand-off's rounds do: it answers the planner's decision, and the planner is asked again only when the feedback comes again. PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param options what the planner decided, and when
 * @param options.decision what the planner decided
 * @param options.now the time of the decision
 */
export function capDecided(queue: Queue, key: string, { decision, now }: { decision: CapDecision; now: number }): Queue {
  const entry = find(queue, key);
  const cap = entry?.capRound;
  if (entry === undefined || cap === undefined || entry.phase !== "finished") return queue;
  if (decision.decision === "waiting") return markedWaiting({ queue, key, entry, decision, now });
  const without = withoutKeys(entry, "capRound");
  const round: Entry = { ...reviewRound(without, openPulls(without), now), feedback: afterDecision(cap.latest, decision.reason), rounds: entry.rounds ?? 0 };
  const decided = logEvent(queuedLast(queue, round), key, { at: now, body: { kind: "cap", step: "decided", detail: shortReason(decision.reason) ?? "no reason given" } });
  return logEvent(decided, key, { at: now, body: { kind: "round", cause: "cap-round", reason: shortReason(cap.latest) } });
}

type WaitingInput = Readonly<{ queue: Queue; key: string; entry: Entry; decision: Extract<CapDecision, { decision: "waiting" }>; now: number }>;

function markedWaiting({ queue, key, entry, decision, now }: WaitingInput): Queue {
  const without = withoutKeys(entry, "capRound");
  const waiting = replace(queue, key, () => ({ ...without, waitingOnTicket: { key: decision.ticket, reason: decision.reason, since: now } }));
  return logEvent(waiting, key, { at: now, body: { kind: "cap", step: "waiting", detail: `${decision.ticket}: ${shortReason(decision.reason) ?? "no reason given"}` } });
}

/**
 * The ticket a run waits on has ended its part (A11-343): its pull request merged, or the tracker completed or canceled it (`why` says which). The wait is dropped and the run goes back on the queue as a round of the worker, which says what happened and
 * counts toward no cap. A run that does not wait on a ticket is left alone. PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param options what ended the wait, and when
 * @param options.why what ended the wait, in words
 * @param options.now the time the wait ended
 */
export function ticketWaitEnded(queue: Queue, key: string, { why, now }: { why: string; now: number }): Queue {
  const entry = find(queue, key);
  const wait = entry?.waitingOnTicket;
  if (entry === undefined || wait === undefined || !isWaiting(entry)) return queue;
  const without = withoutKeys(entry, "waitingOnTicket");
  const feedback = `${wait.key} ${why}, and the board marked this run as waiting on it (${wait.reason.trim()}). Check the pull requests again: re-run what was red, and answer what is still open.`;
  const round: Entry = { ...reviewRound(without, openPulls(without), now), feedback, rounds: entry.rounds ?? 0 };
  const logged = logEvent(queuedLast(queue, round), key, { at: now, body: { kind: "cap", step: "resumed", detail: `${wait.key} ${why}` } });
  return logEvent(logged, key, { at: now, body: { kind: "round", cause: "wait-ended", reason: shortReason(feedback) } });
}

/**
 * Whether `entry` is a finished run that reads Waiting on a ticket: a run its tracker or its pull requests settled does not, whatever it was marked, and neither does one that waits between passes of a repeating step (HEY-140) or for the read of its merged pull requests (HEY-408). PURE.
 * @param entry the run to test
 */
const isWaiting = (entry: Entry): boolean => entry.phase === "finished" && workStatus(entry) === "waiting" && !awaitsNextPass(entry) && !awaitsDeclaration(entry);

/**
 * The finished runs that wait on a ticket (a run the tracker or its pull requests settled waits on none), with the ticket they wait on and since when. PURE.
 * @param queue the queue to read
 */
export const ticketWaits = (queue: Queue): readonly Readonly<{ key: string; on: string; since: number }>[] =>
  queue.entries.flatMap((entry) => (entry.waitingOnTicket !== undefined && isWaiting(entry) ? [{ key: entry.ticket.key, on: entry.waitingOnTicket.key, since: entry.waitingOnTicket.since }] : []));
