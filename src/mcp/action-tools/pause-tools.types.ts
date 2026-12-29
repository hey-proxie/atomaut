/** The body the board's pause route takes: whether the board is to be paused. */
export type PausedBody = Readonly<{ paused: boolean }>;

/** The words an answer says about the board after a pause or an unpause, given how many runs are queued. */
export type PauseWording = (queued: number) => string;
