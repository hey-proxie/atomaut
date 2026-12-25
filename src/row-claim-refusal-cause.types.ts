/** A stand-in for `gh` that returns what it printed, or throws the way a failed `gh` does. */
export type GhStandIn = () => string;

/** A call that is expected to throw, or that returns a value of any kind. */
export type ThrowingCall = () => unknown;
