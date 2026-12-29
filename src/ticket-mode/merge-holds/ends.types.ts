/** When the board last took its hold off each pull request, by its address (epoch milliseconds). */
export type HoldEnds = Readonly<Record<string, number>>;

/** The end of the hold on the pull request at `url`: when the board took it off (epoch milliseconds). */
export type HoldEnd = Readonly<{ url: string; at: number }>;

/** What a test runs while it reads the board's log. */
export type LoggedWork = () => Promise<unknown>;

/** Puts back what a test replaced. */
export type Restore = () => void;
