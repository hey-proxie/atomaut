import type { CheckPlan } from "../../../scripts/check-changed/check-plan.types.ts";

/** The body of a stage that runs in this process: it writes to the output it is given and returns the status it ends with. */
export type InlineStageRun = (out: number) => number;

/** What a stage reads as it starts. */
export type Reading = () => boolean;

/** What happens while a stand-in child of that name runs, answering the status it exits with. */
export type WhileRunning = Readonly<Record<string, InlineStatus>>;

/** The status a stand-in stage ends with. */
export type InlineStatus = () => number;

/** A checkout and the plan of a change to it. */
export type Change = { root: string; plan: CheckPlan };
