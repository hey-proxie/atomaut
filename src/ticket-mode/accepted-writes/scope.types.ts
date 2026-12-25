import type { CallService } from "../outside-calls/call-outcomes.types.ts";

/** The failure a call ended with, and the service it went to. */
export type CallFailure = Readonly<{ service: CallService; failure: unknown }>;

/** A call as the outside client reports it. */
export type WatchedCall = Readonly<{ tried: (failure: unknown) => void; ended: () => void }>;

/** A piece of work run in a watched scope, answering `T`. */
export type Work<T = void> = () => T;
