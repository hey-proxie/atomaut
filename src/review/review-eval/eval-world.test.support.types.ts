import type { EvalDependencies, ReviewRequest } from "./evaluate.types.ts";

/** What the reviewer saw of a run: the prompt it was given, and whether the skill under test was in its tree. */
export type SeenReview = { prompt: string; skill: boolean; };

/** The fake reads and reviewer of a test world, with the prompts the reviewer was asked recorded in `asked`. */
export type RecordingDependencies = EvalDependencies & { asked: string[]; };

/** A reviewer: it is given the request the reviewer runs with, and answers its last message. */
export type ReviewerFunction = (options: ReviewRequest) => string;
