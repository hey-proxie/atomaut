/**
 * The shapes the phase builders read and return: the options of a run, the review walk, and the builders themselves.
 */
import type { TraceEvent } from "../store.ts";
import type { Built, Context, Cut } from "./index.types.ts";

/** The options of one run: its phase, what it is called, when it began and ended, and what is worth saying about it. */
export type CutInput = { phase: string; label: string; from: number; to: number | null; note?: string; };

/** A pull request's opening event, which may carry whether it was opened as a draft. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored opened event holds draft as null when the read could not say, and as an absent key on a line written before the field
export type DraftedEvent = TraceEvent & { draft?: boolean | null };

/** Whether labels name their pull request, which is so when the row has more than one. */
export type LabelOptions = { several: boolean; };

/** Whether a merge is the last of the row, which is the one that closes it. */
export type CloseOptions = { last: boolean; };

/** One step of a review walk: a push, a ready mark, or a review. */
export type ReviewItem = { kind: string; at: number; what: string; };

/** A review round that has begun and not yet been reviewed: when it began and what began it. */
export type PendingReview = { at: number; what: string; };

/** What a review walk reads: the row's context, its steps and the tag its labels carry. */
export type WalkReviewInput = { context: Context; items: ReviewItem[]; tag: string; };

/** The review rounds a walk closed, and the one still pending when it ends. */
export type WalkReviewResult = { rounds: Cut[]; pending: PendingReview | null; };

/** What closing a review reads: the row's context, the pending round, the review and the rounds closed so far. */
export type CloseReviewInput = { context: Context; pending: PendingReview | null; item: ReviewItem; tag: string; rounds: Cut[]; };

/** A phase builder: the runs of one phase of the row, and why there are none when there are none. */
export type Builder = (context: Context) => Built;
