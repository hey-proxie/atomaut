import type { ReviewerFigures } from "../reviewer-port/reviewer-restarts.types.ts";
import type { CallFigures, CallFigure } from "../outside-calls/call-outcomes.types.ts";
import type { LoopReading, LoopSpan } from "./loop-delay.types.ts";
import type { LoopHoldFigures } from "../loop-holds/loop-holds.types.ts";

/** A loop delay over a stretch: p50 and p99 in ms. */
export type Percentiles = Readonly<{ p50Ms: number; p99Ms: number }>;

/** What the pool remembers of its `fill()` passes, in memory. */
export type FillState = {
  /** When the last pass ran to its end, or null before the first one has since this instance started. */
  completedAt: number | null;
  /** Why the latest pass returned early, and when, or null when the latest pass ran to its end. */
  early: Readonly<{ reason: string; at: number }> | null;
  /**
   * Why the board is deliberately starting nothing (an update draining, the instance stopping, a preflight failing, or, from the latest pass, the queue paused, the host's load past its cores or the Claude allowance
   * spent, A11-472), or null. A restart does not mend it.
   */
  holding: string | null;
  /** When `holding` went from null to a reason, or null while nothing holds (A11-473). A hold whose reason changes (the queued count in it, or load turning into a spent allowance) keeps it: it is one hold. */
  holdingSince: number | null;
  /** When queued runs went from none startable to some, or null while none is (HEY-49). The watchdog's stall in starting counts from it. */
  startableSince: number | null;
  /** Since when a slot has been free, with runs queued, none startable and no hold on purpose, or null while that is not so (HEY-297). A start ends it. */
  idleHeldSince: number | null;
  /** How long the startable stretches that have ended since this instance last started a run took, in ms (HEY-271). */
  startableEndedMs: number;
  /** When a run was last recorded as starting by this instance, or null. */
  lastStartAt: number | null;
  /** Whether the instance has been told to stop: it starts nothing while it waits for the runs that are starting. */
  stopping: boolean;
  /** The queued runs the latest pass held for what the board knows of their blockers or plan, with the reason the board shows on their cards (A11-364). */
  held: readonly HeldRun[];
};

/** A queued run held for a read: its key, and why (`blockers unread: <error>, retrying at 22:05Z`). */
export type HeldRun = Readonly<{ key: string; reason: string }>;

export type FillFigures = Readonly<{
  /** Ms since the last completed pass, or null when none has completed since this instance started (`uptimeMs` is then how long it has gone without one). */
  sinceLastCompletedMs: number | null;
  /** The reason the latest pass returned early and how long ago, or null when it did not. */
  lastEarlyReturn: Readonly<{ reason: string; agoMs: number }> | null;
  /** The queued runs the latest pass held because their blockers or plan are unread or too old, and why (A11-364): the runs a read holds, which no other run waits for. */
  held: readonly HeldRun[];
}>;

export type RunFigures = Readonly<{
  /** Ms since a run last started (the queue's latest start), or null when none ever has. */
  sinceLastStartMs: number | null;
  /** Queued entries a pass would start now, and 0 while the board deliberately starts nothing (`holding`). */
  startable: number;
  /** Slots no live run holds. */
  freeSlots: number;
  /** Runs whose agent is not open yet, and how long the oldest has been starting: a restart in that moment finds nothing of them in herdr. */
  starting: number;
  oldestStartingMs: number | null;
  /** Why the board starts nothing on purpose (`FillState.holding`), or null. The watchdog does not restart for `no-start` while it is set (A11-472). */
  holding: string | null;
  /** Ms since `holding` was set, whatever reason it has given since, or null when nothing holds (A11-473). Optional: an instance from before A11-473 does not send it. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before A11-473 does not send it (its doc says so, and it arrives over HTTP), and poolFigures (pool-start/pool-figures.ts) makes null when nothing holds
  holdingForMs?: number | null;
  /** Ms since queued runs last went from none startable to some, or null when none is startable (HEY-49). The watchdog counts a stall in starting from it. Optional: an instance from before HEY-49 does not send it. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before HEY-49 does not send it (its doc says so, and it arrives over HTTP), and poolFigures (pool-start/pool-figures.ts) makes null when nothing holds
  startableForMs?: number | null;
  /** Ms that queued runs could start since this instance last started one, over every stretch: `needs_attention` lists a stall that comes and goes from it (HEY-271). Optional: an instance from before HEY-271 does not send it. */
  startableInAllMs?: number;
  /** Ms since a slot has been free with runs queued and none startable, on a board that is neither paused nor holding on purpose, or null while that is not so: `needs_attention` lists it (HEY-297). Optional: an instance from before HEY-297 does not send it. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before HEY-297 does not send it (its doc says so, and it arrives over HTTP), and poolFigures (pool-start/pool-figures.ts) makes null when nothing holds
  idleHeldForMs?: number | null;
  /** Queued entries, startable or not, for the watchdog's note that it does not restart a board whose queued runs all wait (HEY-49). Optional: an instance from before HEY-49 does not send it. */
  queued?: number;
}>;

export type PoolFigures = Readonly<{ runs: RunFigures; fill: FillFigures; reviewers?: ReviewerFigures }>;

/** Everything `/api/health` serves besides the raw loop readings. `at` is when it was worked out, in ms since the epoch; `uptimeMs` is how long this instance has run. */
export type HealthFigures = Readonly<{
  at: number;
  uptimeMs: number;
  loop: Readonly<{ lastMinute: Percentiles; lastHour: Percentiles }>;
  syncHolds: Readonly<{ lastHour: number; holdMs: number }>;
  /** The board thread's holds over a second in the last hour, and what ran in the longest (HEY-490). Absent from a figure of an instance from before it. */
  loopHolds?: LoopHoldFigures;
  /** Each service's calls over the last hour: Linear, GitHub and herdr. */
  calls: CallFigures;
  /** The one failure figure (A11-436): every call to an outside service over the last hour, each counted once however often it was tried, and how many failed for good. */
  outsideCalls: CallFigure;
  runs: RunFigures;
  fill: FillFigures;
  /** The reviewer starts of the last hour and how many were restarts (A11-519). Absent from a figure of an instance from before it, or of one with no reviewer. */
  reviewers?: ReviewerFigures;
}>;

/** What the loop, the holds and the calls gave: the part of the figures the board thread measures itself. */
export type MeasuredFigures = Readonly<{ loop: LoopReading; hour: LoopSpan; holds: number; calls: CallFigures; loopHolds?: LoopHoldFigures }>;

/** When the instance started, and the time the figures are worked out at, in ms since the epoch. */
export type StartedClock = { startedAt: number; now: number };

/** What the run figures need of the runs: the one holding the queue, the last start, and the time. */
export type RunTiming = { holding: string | null; lastStartAt: number | null; now: number };
