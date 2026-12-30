import type { closurePlan } from "../close-rows-for-merged-pr/closure-plan.ts";
import type { LeftoverRow } from "../index.types.ts";

/** One merged pull request's plan: the rows it closes and the rows it could not read, with the leftover a `Closes: none` named. */
export type PlannedPr = { plan: ReturnType<typeof closurePlan>; unreadable: number[]; leftover: LeftoverRow | undefined; };

/** The plan a `Closes: none` naming the PR's own row makes: the plan, its leftover row, and the rows it could not read. */
export type OwnRowPlan = { plan: ReturnType<typeof closurePlan>; leftover: LeftoverRow; unreadable: number[]; };

/** The facts `closesNoneOwnRowPlan` reads a `Closes: none` on: the PR, its repository, its merge, its branch and its body. */
export type ClosesNoneSweepFacts = { number: number; repo: string; prMergedAt: string | null; headRefName: string | null; prBody: string; };
