/**
 * Types of `pairs.ts`.
 */
import type { Trial } from "./results.types.ts";
import type { Pair, Unpaired } from "./verdict.types.ts";

export type PairedRun = { pairs: Pair[]; unpaired: Unpaired[] };

/** Whether a trial counts towards a share. */
export type TrialPredicate = (trial: Trial) => boolean;

/** One figure of a trial, or null when unknown. */
export type TrialFigure = (trial: Trial) => number | null;
