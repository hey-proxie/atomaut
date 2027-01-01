/**
 * Types of `trials.test.support.ts`.
 */
import type { RunPlan } from "./plan.types.ts";
import type { Trial } from "./results.types.ts";

export type MadeRun = Readonly<{ cases: number; baseline: number; candidate: number; plan?: RunPlan }>;

export type MadeTrial = Pick<Trial, "case" | "arm" | "trial" | "outcome">;

export type TrialChange = (trial: Trial) => Trial;
