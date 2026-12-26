import type { LogSink } from "../index.types.ts";
import type { Sleep } from "../seams.types.ts";

/** A server the listener needs: how to say it, where it listens, and the path that answers when it is up. */
export type Server = Readonly<{ name: string; url: string; path: string }>;

/** What the wait for the servers is run with: how to ask and sleep, the clock, what is logged, and when to stop waiting. */
export type Waiting = Readonly<{
  fetch: typeof fetch; sleep: Sleep; now: () => number; log: LogSink; signal?: AbortSignal;
  /** Whether the listener is to end at this quiet moment, its release replaced. */
  endWhenQuiet?: () => boolean;
}>;

/** The time each server answers from, on the test clock: Whisper and Kokoro. */
export type UpAt = { Whisper: number; Kokoro: number };
