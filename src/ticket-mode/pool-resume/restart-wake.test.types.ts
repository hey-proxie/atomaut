import type { liveRuns } from "./pool-resume-fixture.ts";

/** One live pool run of the restart tests, as `liveRuns` makes it. */
export type LiveRun = Awaited<ReturnType<typeof liveRuns>>;

/** What restarted the run's host: the host's own boot, or herdr. */
export type RestartedBy = "boot" | "herdr";
