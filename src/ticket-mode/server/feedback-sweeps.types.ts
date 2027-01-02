import type { createPool } from "../pool/pool.ts";

/** The pool's sweeps answer a promise (A11-356: they wait on the code host's reads), and a stand-in that does the work at once answers none: the server waits for whichever it is given. */
export type Sweeping<P> = { [K in keyof P]: K extends "watchFeedback" | "releaseReviewers" | "retargetStacked" | "reviewNewHeads" | "startGreenReviewers" | "recoverStalledReviewers" | "lookForReviews" ? (() => void | Promise<void>) | Extract<P[K], undefined> : P[K] };

/** The pool the feedback sweeps are run on: its sweeps, and the ones it may lack. */
export type FeedbackPool = Sweeping<Pick<ReturnType<typeof createPool>, "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "startGreenReviewers" | "recoverStalledReviewers" | "cloneMissing" | "keepRunsCapped" | "lookForReviews">>>;

/** The sweeps the board runs on the feedback cadence, each absent when its feature is off. */
export type BoardSweeps = { dependencyUpdates?: () => void | Promise<void>; unroutedWaits?: () => void | Promise<void>; idleBlockers?: () => void | Promise<void>; idleFill?: () => void | Promise<void>; retro?: () => void | Promise<void>; operator?: () => void | Promise<void>; triage?: () => void | Promise<void>; ciLedger?: () => void; history?: () => void; cloneInstall?: () => void | Promise<void> };

/** A sweep that runs, the line its failure is said as, and the interval it runs on when it is not the feedback cadence. */
export type FeedbackSweep = { sweep: SweepRun; failure: string; ms?: number };

/** A sweep, which may answer a promise or nothing. */
export type SweepRun = () => unknown;

/** Runs a sweep on its own turn, and says nothing of what it answers. */
export type TurnRun = () => void;

/** Schedules a run at an interval, in milliseconds. */
export type EverySchedule = (run: () => void, ms: number) => unknown;

/** The board's CI ledger and history sweeps, each absent when its feature is off. */
export type LedgerSweepsGiven = Readonly<{ ciLedger?: () => void; history?: () => void }>;

/** The pool's stalled-reviewer sweep, absent when the pool has none. */
export type StalledReviewersGiven = Readonly<{ recoverStalledReviewers?: () => void | Promise<void> }>;

/** A sweep as the server schedules it: the run that is started on its turn, and the interval it is started at. */
export type ScheduledSweep = { run: TurnRun; ms: number };

/** A queued line of a run's log, which may say the board queued it on another's behalf. */
export type QueuedLogLine = { by?: string };

/** A callback run once a sweep has settled. */
export type Settled = () => void;
