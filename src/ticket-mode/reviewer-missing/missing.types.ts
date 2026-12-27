/** The gate as a look read it: why it refuses, or null when it loads. */
export type GateRead = Readonly<{ refusal: string | null }>;

/** What a look at the gate found: the gate as read, else why it could not be looked at. */
export type GateLook = GateRead | Readonly<{ failure: string }>;

/** Loads the reviewer's gate afresh, and answers what it found. */
export type LookAtGate = () => Promise<GateLook>;

/** The line last logged, and when in ms. */
export type Said = Readonly<{ sentence: string; at: number }>;

/** The last line of the gate's child, read as JSON. */
export type ChildAnswer = Readonly<{ refusal?: unknown }> | null;
