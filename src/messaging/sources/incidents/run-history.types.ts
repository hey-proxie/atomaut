import type { RunAnswer } from "../answers.types.ts";

/** Whether a run is bad, for the runs of one workflow. */
export type RunPredicate = (run: RunAnswer) => boolean;
