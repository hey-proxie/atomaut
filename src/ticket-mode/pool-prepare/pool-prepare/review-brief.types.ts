import type { GatheredRun } from "../pool-prepare.types.ts";

/** What the brief of a review round is written from, beside the pool and the run's entry. */
export type ReviewBriefGiven = Readonly<{ run: GatheredRun; resumed: boolean; reviewNotes: string | undefined }>;
