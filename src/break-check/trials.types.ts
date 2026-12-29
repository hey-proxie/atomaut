/** The shapes only `trials.ts` makes. */
import type { Helpers, SharedTrials } from "./index.types.ts";

/** What one job does until it has no more to do. */
export type Working = (shared: SharedTrials, job: number) => Promise<void>;

/** A further job, and what says whether it is wanted and makes its copy ready. */
export type Further = Readonly<{ job: number; helpers: Helpers }>;

/** How many jobs are under way. */
export type LiveJobs = () => number;

/** The test `files` of one batch, and the `job` that runs them. */
export type Batch = Readonly<{ job: number; files: readonly string[] }>;
