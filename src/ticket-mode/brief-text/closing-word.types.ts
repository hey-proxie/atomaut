import type { PlanStep } from "../board-view/plan-steps.types.ts";
import type { PullState } from "../ticket-source/source.ts";

/** One other pull request of the run that holds the one reviewed: its url and its state. */
export type Sibling = Readonly<{ url: string; state: PullState }>;

/** What the closing word of a ticket is written from: its key, its step, what is partial, and its siblings. */
export type ClosingWordInput = Readonly<{ key: string; step: PlanStep | null; partial: string | null; siblings: readonly Sibling[] }>;
