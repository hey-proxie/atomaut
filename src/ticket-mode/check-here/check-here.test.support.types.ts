/** The shapes the tests of `check_here` use (HEY-580). Types only. */

/** One Bash call a test's transcript replays: its command, and what Claude Code recorded of its result. */
export type ReplayedCall = Readonly<{ command: string; result?: unknown; content?: string; isError?: boolean }>;

/** Where a replayed call stands in its transcript: its place, and the run's folder. */
export type Placed = Readonly<{ index: number; cwd: string }>;

/** What a route answers a test with, whichever it is. */
export type Answered = Readonly<{ error: string; id: string; waits: string; state: string }>;

/** A judgment of a stop that asks for something. */
export type Asking = Readonly<{ ask: string }>;

/** The settings file of a run, as far as a test reads it. */
export type RunSettings = Readonly<{ hooks: Readonly<Record<string, unknown>> }>;

/** The clock a test moves. */
export type Clock = Readonly<{ at: number }>;

/** One pass of the pool, with its work settled. */
export type Tick = () => Promise<void>;
