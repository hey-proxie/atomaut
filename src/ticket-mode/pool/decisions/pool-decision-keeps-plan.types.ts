
/** One step of a plan a test queues: its number, the count of steps, and the pull requests it opens. */
export type PlanStep = { step: number; of: number; prs: readonly string[] };
