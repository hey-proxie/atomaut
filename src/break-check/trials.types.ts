/** The shapes only `trials.ts` makes. */
import type { SharedTrials } from "./index.types.ts";

/** What one job does until it has no more to do. */
export type Working = (shared: SharedTrials, job: number) => Promise<void>;
