/** The kind and reason a run's outcome was written with. */
export type KindAndReason = { kind: string; reason: string };

/** A herdr stand-in whose calls are read: each call's arguments. */
export type CallsOf = { calls: string[][] };

/** The options of a run that is idle with work to do: whether its read is refused, and what it waits on. */
export type IdleWorkOptions = { refuseRead?: boolean; wait?: Record<string, unknown> };
