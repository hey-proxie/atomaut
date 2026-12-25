/**
 * Types of `compare.ts`: a ticket's scores in both runs, the test that counts one in a total, and the cells a comparison is laid out in.
 */
import type { TicketResult } from "../readings/run-eval.ts";

/** One ticket's scores, as a stored run records them. */
export type Scores = TicketResult["scores"];

/** A ticket both runs have: its scores in A and in B. */
export type Pair = Readonly<{ ticket: string; a: Scores; b: Scores }>;

/** Tells whether one ticket's scores count in a total. */
export type ScorePredicate = (scores: Scores) => boolean;

/** A number in A and in B, and how it shows: its decimals, and the unit written after each number. */
export type NumberCell = { before: number | null; after: number | null; digits?: number; unit?: string };

/** The tickets a score is totalled over, how one score is read from a side's scores, and how the known values add up. */
export type KnownCell = {
  pairs: readonly Pair[];
  score: (scores: Scores) => number | null;
  total: (values: readonly number[]) => number | null;
  digits?: number;
};
