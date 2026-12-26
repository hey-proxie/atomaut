/** One watch pass of the board, awaited by a test. */
export type PassStep = () => Promise<void>;

/** Puts back what a test swapped out. */
export type Restore = () => void;
