import type { liveRuns } from "../../claude-account/allowance-fixture.ts";
/** How a test idles a run's note: the pane it shows, and when its live work ends. */
export type IdleOnNoteOptions = Readonly<{ screen?: string; untilIn?: number }>;

/** What the allowance fixture makes of its live runs for an idle test: the runs it is handed and reads. */
export type LiveRunsMade = Awaited<ReturnType<typeof liveRuns>>;
