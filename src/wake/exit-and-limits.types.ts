import type { lookupHeldRows } from "../row-claim/own-pr-health-rule.ts";
import type { CanaryState } from "../org-health/fleet-build-readings.ts";
import type { CommandRunner, LabelReading, LiveAgent } from "./index.types.ts";

/** The options of {@link freeLimitMenuSeats}: the runner, the home folder, the clock, the line printer and the canary state. */
export type FreeLimitMenuOptions = { run?: CommandRunner; home?: string; now?: number; say?: (line: string) => void; state?: CanaryState; };

/** The reads an allowance message takes: the runner, the home folder and the clock. */
export type LimitMenuReadSeams = { run: CommandRunner; home: string; now: number; };

/** An order that may carry a fallback session, and when the fallback applies. */
export type FallbackOrder = { session: string; fallback?: string; fallbackOnlyIfAbsent?: boolean; };

/** The engineer roster a route offers work to, and the eligibility question asked of each engineer. */
export type RosterRoute = { roster: string[]; ineligibleReason?: LabelReading; };

/** A finishing order, as the relane reads it: the seat it is addressed to, its cause key and prompt, and whether its cause allows a re-lane. */
export type FinishingOrder = { session: string; causeKey: string; prompt: string; mayRelane?: boolean; };

/** The seams of {@link relaneTarget}: the deferral history, the clock, the live seats, the roster, the eligibility question and the ended seats. */
export type RelaneSeams = {
  deferredSince?: Map<string, number>; now: number; live: LiveAgent[]; roster: string[];
  ineligibleReason?: LabelReading; goneSeats?: ReadonlyMap<string, string>;
};

/** The engineer a finishing order is re-laned to, with the order rewritten for it. */
export type RelanedTarget = { label: string; order: { prompt: string; }; };

/** Whether a seat is still held for an order: whether it has ended, and since when it has been busy. */
export type SeatHold = { ended: boolean; since: number | undefined; now: number; };

/** The input of the sentence that says why a deferred order was not taken: the seat, whether it has ended, and since when it has been busy. */
export type DeferralInput = { session: string; ended: boolean; since: number | undefined; now: number; };

/** One spare instance: when it was first seen, and every row it has been seen holding. */
export type SpareInstance = { spawnedAt: number, rows: number[] };

/** The options of {@link engineerEligibility}: the held-rows lookup, the warning, the drained and spare seats, and the persistent ones. */
export type EligibilityOptions = {
  lookup?: typeof lookupHeldRows; warn?: (line: string) => void; drained?: readonly string[];
  spare?: (label: string) => boolean; persistent?: (label: string) => boolean; instances?: Record<string, SpareInstance>;
};

/** The seams an engineer's eligibility is judged with, built once per tick. */
export type EligibilityDependencies = {
  memo: Map<string, string | null>; persistent: (label: string) => boolean; drained: readonly string[]; spare: (label: string) => boolean;
  instances: Record<string, SpareInstance>; lookup: typeof lookupHeldRows; warn: (line: string) => void;
};

/** The input of the first free engineer: the roster, the live seats, the eligibility question and the seats already skipped. */
export type FirstFreeEngineerInput = {
  roster: string[]; agents: LiveAgent[]; ineligibleReason: LabelReading; skipped: Map<string, string>;
};

/** The session and cause of an order, as a spawn reads them. */
export type OrderCauseKey = { cause?: string; causeKey: string; };

/** The settled-red order fields a pull request is read from, and the cause that says it is a red check. */
export type Enrichable = { session: string; causeKey: string; prompt: string; cause?: string };

/** The pull request a settled-red order is about, with the head and whether it is a re-fail. */
export type RedPullRequest = { key: string; repo: string; number: number; head8: string; refail: boolean };
