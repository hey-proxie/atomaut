import type { FixRow, TimedRelease } from "./ancestry-history.types.ts";
import type { Context } from "./ancestry-history.types.ts";
import type { MergedPr, Regression } from "./index.types.ts";

/** A commit with the time it was merged or fixed, in ms. */
export type TimedCommit = { commit: string; at: number; };

/** The releasable merges and the regression rows the oldest commit is read from. */
export type OldestCommitOptions = { releasable: MergedPr[]; regressions: Regression[]; };

/** The regression rows, each with the release that closes it, and the window they are read in. */
export type RestoreOptions = { rows: FixRow[]; windowStart: number; now: number; };

/** The minutes each restored or still open row waited, and how many were open or unattributed. */
export type RestoreTally = { minutes: number[]; unrestored: number; unattributed: number; };

/** The releases in the window and the releases that closed a regression row. */
export type ChangeFailureOptions = { inWindow: TimedRelease[]; fixes: TimedRelease[]; };

/** The releasable merged pull requests, the ancestry context and the time the reading is taken. */
export type LeadTimeOptions = { releasable: MergedPr[]; context: Context; now: number; };

/** The lead time block of a reading, and the reason it could not be read when it could not. */
export type LeadTimeResult = { block: object | null; reason: string | null; };

/** The minutes each released merge waited, and each unreleased merge at its current age. */
export type LeadTimes = { minutes: number[]; unreleased: { number: number; minutes: number; }[]; };

/** One merged pull request added to the lead times, with the context it is placed with and the time. */
export type AddLeadTimeOptions = { pr: MergedPr; context: Context; now: number; };

/** The releases, the releasable merges and the time the deployment frequency is read at. */
export type DeploymentOptions = { releases: TimedRelease[]; releasable: MergedPr[] | null; now: number; };
