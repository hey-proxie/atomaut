/** The last good answer `ticket:ui` kept for an SSH connection, and when it read it (an ISO time). */
export type LastKnown<T> = Readonly<{ data: T; readAt: string }>;

/**
 * What a call to the instance API comes to, as data: the server's JSON on success, or the failure with the server's own sentence as its refusal.
 */
export type Answer<T> = Readonly<{ ok: true; data: T }> | Readonly<{ ok: false; status: number; refusal: string; unreachable: boolean; lastKnown?: LastKnown<T> }>;

/** The parsed JSON of an answer, wrapped so that a null can mean "not JSON". */
export type JsonBody = Readonly<{ value: unknown }>;

/** A value a proxy kept, as the `lastKnown` of a "cannot reach" answer carries it, before its time is checked. */
export type KeptValue<T> = { value: T; readAt?: unknown };

/** The `lastKnown` field of a failed answer's JSON, if it has one. */
export type LastKnownHolder = { lastKnown?: unknown };

/** The `error` field of a failed answer's JSON, if it has one. */
export type ErrorHolder = { error?: unknown };
