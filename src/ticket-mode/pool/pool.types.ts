/** How a review is asked for by hand: whether it restarts the reviewers. */
export type ReviewHow = Readonly<{ restart: boolean }>;

/** What runs when a pass asked for after a queued run has ended. */
export type PassDone = () => void;
