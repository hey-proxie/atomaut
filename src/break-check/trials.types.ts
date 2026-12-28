/** The shapes only `trials.ts` makes. */
import type { SharedTrials } from "./index.types.ts";

/** What one job does until it has no more to do. */
export type Working = (shared: SharedTrials, job: number) => Promise<void>;

/** The test `files` of one batch, and the `job` that runs them. */
export type Batch = Readonly<{ job: number; files: readonly string[] }>;
