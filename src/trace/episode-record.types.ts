/** The record of an open incident, kept beside the store: whether it is open, when it began, and which of its two effects have landed. */
export type Episode = { open: boolean; since: number | null; commented: boolean; ordered: boolean };

/** An effect to send: it may be async, and may throw. */
export type SendEffect = () => void | Promise<void>;
