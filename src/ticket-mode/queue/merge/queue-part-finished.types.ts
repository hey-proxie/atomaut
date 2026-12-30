import type { PullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";

/** A step an outcome's words name, with the plan's size where they give it, and whether they say it is finished. */
export type Mention = Readonly<{ step: number; of: number | null; isFinished: boolean }>;

/** What a run's merged bodies declare once its outcome is read, and the outcome's words that changed it, or null when they changed nothing. */
export type OutcomeFinished = Readonly<{ declared: PullDeclared; words: string | null }>;
