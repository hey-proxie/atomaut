/** A call that may throw: what it does is what `thrownBy` runs. */
export type ThrowingCall = () => unknown;

/** What a failed child reports when it throws: its exit status and its stderr. */
export type ThrownFault = { status?: number, stderr?: string };
