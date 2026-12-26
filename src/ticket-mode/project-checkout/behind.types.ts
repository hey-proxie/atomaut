/** How many commits `HEAD` lacks of a ref, and when (ms) the oldest first-parent one of them was committed. */
export type Behind = Readonly<{ commits: number; since: number }>;
