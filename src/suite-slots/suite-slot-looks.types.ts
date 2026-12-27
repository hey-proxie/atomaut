/** What a run's looks at the slots are made of: the slot folder, the `flock` that waits, and, for a test, how a slot is seen to be held. */
export type LooksOptions = Readonly<{ directory: string; flock: string; isShownHeld?: (directory: string, index: number) => boolean }>;

/** One try at a slot: what it took, or null when another process holds the slot. */
export type Take<Taken> = () => Promise<Taken | null>;
