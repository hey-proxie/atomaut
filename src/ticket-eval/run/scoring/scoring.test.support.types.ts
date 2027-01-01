/** The fixture world of `scoring.test.support.ts`. */
import type { RunWorld } from "../run.test.support.types.ts";

export type ScoringWorld = RunWorld & Readonly<{
  /** The merged work, with and without a test only the host can pass. */
  answers: Readonly<{ plain: string; withHostTest: string }>;
}>;
