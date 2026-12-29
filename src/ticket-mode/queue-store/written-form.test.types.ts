/** A run as the older release reads it: the fact this test reads, and the runs it carries. */
export type OlderRun = { projectRepo?: unknown; talkFrom: OlderRun; afterRound: OlderRun; cycleRound: { before: OlderRun } };

/** A queue written whole, as the older release reads it. */
export type OlderForm = { entries: OlderRun[]; runLog: Record<string, unknown> };
