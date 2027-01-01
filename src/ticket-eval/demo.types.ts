/**
 * Types of `demo.ts`: what one made-up run is built from, and the results it gives.
 */
import type { Outcome, Results, Revision, Trial } from "./results.types.ts";

/** What one made-up trial is: which it is, how it ended, and its case's place from 0. */
export type MadeDemoTrial = Pick<Trial, "case" | "arm" | "trial" | "outcome"> & Readonly<{ index: number }>;

export type ScenarioSpec = Readonly<{
  name: string;
  shows: string;
  /** How every trial of the case at an index ends in this arm. */
  baseline: (index: number) => Outcome;
  candidate: (index: number) => Outcome;
  candidateRevision?: Revision;
}>;

export type Scenario = Readonly<{ name: string; shows: string; results: Results }>;
