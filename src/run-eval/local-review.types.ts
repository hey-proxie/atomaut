import type { CountedReview, ReviewAsk } from "./codex-reviewer.types.ts";

/** The pre-PR reviews of one ticket: how many ran, and their tokens added up, null when any one's is unknown. */
export type LocalReviews = Readonly<{ count: number; tokens: number | null }>;

/** The real reviewer a counting reviewer wraps: it answers with its text and the tokens it used. */
export type CountedReviewer = (ask: ReviewAsk) => Promise<CountedReview>;

/** The reviewer the worker is handed: it answers with the text only, its tokens counted to the record as they go. */
export type TextReviewer = (ask: ReviewAsk) => Promise<string>;
