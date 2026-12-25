/** One queued order as the handoff queue holds it, before any delivery mark. */
export type QueuedOrder = { id: string; session: string; prompt: string; queuedAt: number };

/** A fake herdr for a test: `run` answers one command and `calls` keeps every argument list it was given. */
export type RecordingRunner = { run: (arguments_: string[]) => string; calls: string[][] };

/** Decides whether a herdr command line, joined into one string, fails. */
export type RefusalCheck = (said: string) => boolean;

/** The clock and spacing of the orders a backlog fixture makes. */
export type BacklogOptions = { now: number; gap?: number };
