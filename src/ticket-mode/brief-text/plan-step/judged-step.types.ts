import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";

/** A step whose pull requests merged, with their web addresses. */
export type DeliveredStep = Readonly<{ step: number; prs: readonly string[] }>;

/** The step a pull request is judged against. `part` is set when that is not the step its `Partial:` line names, and `merged` holds the steps already delivered, left out when there are none. */
export type JudgedStep = PlanStep & Readonly<{ part?: true; merged?: readonly DeliveredStep[] }>;
