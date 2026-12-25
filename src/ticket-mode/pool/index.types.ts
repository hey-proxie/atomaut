/** Lets a waiting promise go on. */
export type Release = () => void;

/** A rule a deny file lists: a pattern the path must not match. */
export type DenyRule = { pattern: string };
