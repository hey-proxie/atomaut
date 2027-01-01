/** The fixture world of `scoring.test.support.ts`. */
import type { RunWorld } from "../run.test.support.types.ts";

export type ScoringWorld = RunWorld & Readonly<{
  /** The merged work, with and without a test only the host can pass. */
  answers: Readonly<{ plain: string; withHostTest: string }>;
}>;

/** What a builder does to its tree, given `at`: where a file of the tree is. */
export type Work = (at: (name: string) => string) => void;

/** Scores what a builder's `work` leaves, and answers the outcome. */
export type Judge = (work: Work) => Promise<string>;
