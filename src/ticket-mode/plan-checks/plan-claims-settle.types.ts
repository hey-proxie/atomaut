// @ts-check
/** What a planning run of the test is given: whether the tickets have spent their fresh planners, and the plan the held ticket's folder holds. */
export type PlanningOptions = { spent?: boolean; held?: string };

/** A ticket the test's tracker was asked to attach a plan to, and the files it was given. */
export type AttachedPlan = { key: string; files: string[] };

/** The claims the run wrote for the paths another ticket holds: its key, its state and the paths. */
export type GivenClaim = { key: string; state: string; paths: string[] };
