import type { CutLine, OutcomeRecord, OutcomeRun, TranscriptRead } from "./index.types.ts";

/** The review the board saw: the pull request and head, its verdict and when GitHub says it was posted. */
export type SeenReview = Readonly<{ pr: string; head: string; verdict: string; posted: number }>;

/** The reviewer's transcript as it was read, and the time the review is recorded. */
export type ReviewRecording = { read: TranscriptRead; now: number };

/** A review's end: the run with the review added, and the record it makes. */
export type ReviewEnd = Readonly<{ outcomeRun: OutcomeRun; record: OutcomeRecord; cut: readonly CutLine[] }>;

/** A reviewer's Codex session as the test writes its rollout: where it ran, and one request per `[at, input, cached, output]`. */
export type RolloutSession = { cwd: string; requests: readonly (readonly [number, number, number, number])[] };

/** The time a held run's review is read at, in ms. */
export type HeldAt = { at: number };

/** One model's spend as the tests read it: its input, cached input and output tokens. */
export type ModelSpend = Readonly<{ input: number; cacheRead: number; output: number }>;

/** A piece of work a test awaits, such as one that writes to standard error. */
export type AsyncWork = () => Promise<void>;

/** Puts back what a test replaced, such as the write function of standard error. */
export type Restore = () => void;
