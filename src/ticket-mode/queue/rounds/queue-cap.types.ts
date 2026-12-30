import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import type { ConflictOn } from "./queue-conflict-rounds.types.ts";
import type { Finding } from "./queue-finding-rounds.types.ts";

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

export type WaitingInput = Readonly<{ queue: Queue; key: string; entry: Entry; decision: Extract<CapDecision, { decision: "waiting" }>; now: number }>;

/** The feedback the planner at a run's cap answers with, and when. */
export type CapPlannerFeedback = { feedback: string; now: number };

/** The planner's decision at a run's cap, and when it was made. */
export type CapDecisionAt = { decision: CapDecision; now: number };

/** Why a ticket's wait ended, and when. */
export type TicketWaitEndAt = { why: string; now: number };

/** A ticket wait the board still holds: the run waits on the ticket `on`, since `since`. */
export type OpenTicketWait = Readonly<{ key: string; on: string; since: number }>;
