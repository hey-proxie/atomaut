import type { liveRuns } from "./pool-resume-fixture.ts";

export type Run = Awaited<ReturnType<typeof liveRuns>>;

/** What the restarts file holds of the owed runs, as the test reads it. */
export type OwedFile = { owed?: object };
