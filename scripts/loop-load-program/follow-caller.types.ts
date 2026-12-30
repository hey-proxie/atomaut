/**
 * The types of `follow-caller.ts`.
 */

/** Stops following the caller's signals, so that the instance is no longer ended with it. */
export type Unfollow = () => void;

/** A handler for one of the signals that end a caller. */
export type SignalHandler = () => void;
