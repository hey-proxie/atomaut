/** A source of random numbers in [0, 1), seeded or real. */
export type Random = () => number;

/** Puts back what a test replaced, such as the clock. */
export type Restore = () => void;

/** What an event does to the made-up pull request it happens to. */
export type EventEffect = (random: Random) => void;
