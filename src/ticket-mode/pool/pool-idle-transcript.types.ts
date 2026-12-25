import type { liveRuns } from "../claude-account/allowance-fixture.ts";
export type Run = Awaited<ReturnType<typeof liveRuns>>;

/** How a test idles a run's note: the pane it shows, and when its live work ends. */
export type IdleOnNoteOptions = Readonly<{ screen?: string; untilIn?: number }>;
