import type { liveRuns } from "./pool-resume-fixture.ts";

/** One live pool run of the resume-menu tests, as `liveRuns` makes it. */
export type LiveRun = Awaited<ReturnType<typeof liveRuns>>;

/** The options of `bootedOntoMenu`: the pane the host boots onto, and the outcome the run wrote before it went idle. */
export type BootedMenuOptions = Readonly<{ screen?: string; outcome?: Record<string, unknown> }>;
