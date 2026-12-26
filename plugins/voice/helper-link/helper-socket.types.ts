/** One request line to the helper: its operation and what it carries. */
export type Request = Readonly<Record<string, unknown>>;

/** How a play ended: all of it played, or cut short. */
export type PlayEnd = "done" | "stopped";

/** One play: its `request` line, the raw PCM `audio` that follows it (none for a sound file), the `signal` that cuts it, and `onPlaying`, called once the helper has the request. */
export type Play = Readonly<{ request: Request; audio: AsyncIterable<Uint8Array> | null; signal: AbortSignal; onPlaying?: () => void }>;

/** A step with nothing to give back. */
export type Action = () => void;

/** Hands `value` on to whoever waits for it. */
export type Resolve<Value> = (value: Value) => void;

/** Hands `error` on to whoever waits for a result. */
export type Reject = (error: Error) => void;

/** The end the helper names in its answer to a play. */
export type EndAnswer = Readonly<{ end?: unknown }>;

/** Where a line read from a socket goes: its line, or the error that ends the reading. */
export type Settle = Readonly<{ resolve: Resolve<string>; reject: Reject }>;
