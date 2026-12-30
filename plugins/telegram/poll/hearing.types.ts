/** A clock: a function that returns the current time in epoch milliseconds. */
export type Clock = () => number;

/** What the loop is told of each poll: a good one, or a failed one with its reason. */
export type Hearing = { good: () => void; failed: (reason: string) => void };

/** When the last good poll was, and whether it has been said that there is none. */
export type Heard = Readonly<{ goodAt: number; isSaid: boolean }>;

/** A thunk that says something once: it takes no arguments and returns nothing. */
export type SayIt = () => void;
