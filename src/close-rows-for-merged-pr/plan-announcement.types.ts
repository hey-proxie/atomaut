import type { ClosureBasis } from "./closure-plan.types.ts";

/** A body's plan as it is announced: whose word it is, the declared rows, and the declared rows that could not be read. */
export type BodyPlanFacts = { basis: ClosureBasis; declared: number[]; unreadable: number[]; };
