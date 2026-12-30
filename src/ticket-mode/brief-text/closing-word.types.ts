import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { PlanStep } from "../board-view/steps/plan-steps.types.ts";

/** One other pull request of the run that holds the one reviewed: its url and its state. */
export type Sibling = Readonly<{ url: string; state: PullState }>;

/** What the closing word of a ticket is written from: its key, its step, what is partial, and its siblings. */
export type ClosingWordInput = Readonly<{ key: string; step: PlanStep | null; partial: string | null; siblings: readonly Sibling[] }>;
