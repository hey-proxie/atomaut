/** What the tracker does with the nth attach (from 1): throws, or takes the plan. */
export type Attempt = (attempt: number, key: string) => void;

/** The options a planning test is set up with: the keys, whether the planner runs in a batch, and whether the planning is spent. */
export type PlanningOptions = { keys?: string[]; batch?: boolean; spent?: boolean };

/** One attach a planning test records: the key, and the files it was given. */
export type PlanCall = { key: string; files: string[] };
