/** One refresh of the tracker. */
export type Refresh = () => Promise<void>;

/** The pull requests a run ended with merged, and the refresh to start. */
export type MergedEnd = Readonly<{ urls: readonly string[]; refresh: Refresh }>;

/** A refresh as the timer asks for it, and as a merged end does. */
export type SerialRefresh = Readonly<{ timed: Refresh; owed: Refresh }>;

/** Lets a refresh a test holds end. */
export type Release = () => void;

/** The refresh under way, and when it started. */
export type Running = Readonly<{ since: number; done: Promise<void> }>;

/** The time now, in milliseconds. */
export type Now = () => number;
