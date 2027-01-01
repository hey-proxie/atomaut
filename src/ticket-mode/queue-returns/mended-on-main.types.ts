import type { finishedRun } from "../pool-merge-queue/merge-queue-fixture.ts";

/** A finished run the mended-on-main tests watch. */
export type Run = ReturnType<typeof finishedRun>;
