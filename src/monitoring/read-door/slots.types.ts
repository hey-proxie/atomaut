/** Gives a slot back. */
export type Release = () => void;

/** Takes a slot: how to give it back, or null when none came free in time. */
export type Slots = () => Promise<Release | null>;
