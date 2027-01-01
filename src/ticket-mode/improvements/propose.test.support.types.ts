import type { ArmName } from "../../ticket-eval/results.types.ts";
import type { EvaluationAsk, Evaluator } from "./evaluator.types.ts";
import type { ProposeDependencies } from "./propose.types.ts";

export type CaseSplit = "development" | "holdout";

/** What a stand-in evaluation shows: which arms pass their cases, what a candidate's trial costs, and whether it was cancelled. */
export type Shown = Readonly<{ passing?: readonly ArmName[]; candidateCost?: number; isCancelled?: boolean }>;

export type StandIn = Readonly<{ evaluator: Evaluator; asked: EvaluationAsk[] }>;

/** What a test changes of the dependencies, and what its evaluation shows. */
export type Changes = Partial<ProposeDependencies> & Readonly<{ shown?: Shown }>;
