/** One refresh of the tracker. */
export type Refresh = () => Promise<void>;

/** The pull requests a run ended with merged, and the refresh to start. */
export type MergedEnd = Readonly<{ urls: readonly string[]; refresh: Refresh }>;

/** Whether another refresh is owed once the one under way ends. */
export type RefreshState = { isOwed: boolean };

/** A refresh as the timer asks for it, and as a merged end does. */
export type SerialRefresh = Readonly<{ timed: Refresh; owed: Refresh }>;

/** Lets a refresh a test holds end. */
export type Release = () => void;
