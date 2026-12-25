import type { CommandRunner, LiveAgent, SeatStatus } from "./index.types.ts";
import type { RowRef } from "../ticket-mode/seat-prompt/delivered-text.types.ts";

/**
 * `absentTicks` counts complete listings that lacked it; `absentNoted` is the last thing written to the absences ledger about it, so a state that does not change writes one line and not one per tick. `duplicateNoted` is how many agentless duplicates the ledger last said it saw (#3482).
 */
export type ReviewerInstance = {spawnedAt: number, absentTicks?: number, absentNoted?: string, duplicateNoted?: number};

/** The seams the end of finished reviewers takes: the registry, the clock, the runner, the PR state reader, the checkout remover and the record writers. */
export type EndFinishedDependencies = { registry: Record<string, ReviewerInstance>; now: number; run: CommandRunner; prState: (pr: number, key: string) => string | null; removeCheckout: (session: string, pr: number, key: string) => string | null; record: (line: object) => void; warn: (line: string) => void; recordAbsence?: (line: object) => void; endRuns?: (session: string) => void; };

/** What the end of finished reviewers leaves: the sessions ended, the ones cleared, and the registry as it now is. */
export type EndFinishedResult = { ended: string[]; cleared: string[]; registry: Record<string, ReviewerInstance>; };

/** The input of reconciling an open reviewer: its session and pull request, the live seats and the registry entry before. */
export type ReconcileInput = { session: string; pr: number; agents: LiveAgent[]; before: ReviewerInstance; };

/** The seams reconciling an open reviewer takes: the clock, the runner, the warning writer and the absence record. */
export type ReconcileDependencies = { now: number; run: CommandRunner; warn: (line: string) => void; recordAbsence?: (line: object) => void; };

/** A note that a reviewer is absent: its session and pull request, the event and the ticks it has been absent for. */
export type AbsenceNote = { session: string; pr: number; event: string; ticks: number; complete: boolean; agentless: boolean; };

/** The seams noting an absence takes: the clock, the warning writer and the absence record. */
export type AbsenceDependencies = { now: number; warn: (line: string) => void; recordAbsence?: (line: object) => void; };

/** The input of the duplicate-workspace note: the session and pull request, and the seats holding its label. */
export type DuplicatesInput = { session: string; pr: number; holders: SeatStatus[]; };

/** What herdr's listing says about a reviewer's seat: whether it is listed, whether the listing is complete, and whether it is agentless. */
export type ObserveFlags = { listed: boolean; complete: boolean; agentless?: boolean; };

/** What observing an open reviewer gives: its entry after the observation, the event it raised, and the ticks it has been absent for. */
export type ObservedReviewer = { entry: ReviewerInstance | null; event: string | null; absentTicks: number; };

/** The seams reading a reviewed pull request's state: the state reader and the warning writer. */
export type ReviewedStateDependencies = { prState: (pr: number, key: string) => string | null; warn: (line: string) => void; };

/** The input of ending one finished reviewer: its session, its pull request, its state, and whether its entry was restored. */
export type EndReviewerInput = { session: string; instance: RowRef | null; state: string; restored: boolean; };

/** The seams ending one finished reviewer takes: the clock, the runner, the checkout remover, the record writer and the warning writer. */
export type EndReviewerDependencies = { now: number; run: CommandRunner; removeCheckout: (session: string, pr: number, key: string) => string | null; record: (line: object) => void; warn: (line: string) => void; };

/** Whether a reviewer's entry was restored, as the end of finished reviewers reads it. */
export type RestoredState = { restored: boolean; };

/** The input of removing a finished reviewer's checkout: its session, pull request and key, and the seams that remove it. */
export type CheckoutRemovalInput = { session: string; pr: number | null; key: string; dependencies: EndReviewerDependencies };
