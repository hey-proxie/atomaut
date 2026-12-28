import type { Dispatch, SetStateAction } from "react";

import type { Answer } from "./answer.types.ts";
import type { Poller } from "./poller.types.ts";
import type { ViewConnection } from "./types.ts";

/**
 * Where a page's data is: `loading` until the first answer, then `ready` or `empty`, or after a failure `error` (an error the server answered with), `unreachable` (an SSH connection
 * its proxy cannot reach) or `reconnecting` (no answer, or a 502 or 503: the instance or the service in front of it is restarting, and the poll is trying again).
 */
export type PollState = "loading" | "ready" | "empty" | "error" | "unreachable" | "reconnecting";

export type PollView<T> = Readonly<{
  state: PollState;
  /** The last good data: kept through `error`, `unreachable` and `reconnecting`, which is what a "Last known" view shows. Null before the first success. */
  data: T | null;
  /** The last failure's sentence as the server worded it, or null after a success. */
  refusal: string | null;
  /**
   * True while `data` is the answer the tab kept from an earlier page (`session-cache.ts`) and no read made here has answered with data yet. A control that writes waits for
   * fresh data, so a person does not meet the server's refusal of a stale base just for clicking in the first moment after a navigation.
   */
  cached: boolean;
}>;

export type PollOptions<T> = Readonly<{
  connection: ViewConnection | null;
  /** Whether a good answer is "nothing here": an empty array unless the page says otherwise. */
  isEmpty?: (data: T) => boolean;
  /** False for a read made once per connection and not again, unless `refresh` asks (see `startPolling`). True by default. */
  repeat?: boolean;
  /** The longest wait between reads while they fail, asked each time one is scheduled (see `startPolling`): the shell caps it while the page shows the Updating screen. */
  maxWaitMs?: () => number;
  /** False for a read not made at all, as for a thing the instance does not have. True by default. */
  enabled?: boolean;
  /** False for a read whose answer the tab does not keep: its kept answer is still looked up, so a start with none is still a miss. True by default. */
  keep?: boolean;
}>;

/** What a hook returns beyond the view: `refresh` reads now, `readAt` is when the last good data was read (null before the first), and `current` is the data fresh enough to act on. */
export type Poll<T> = PollView<T> & Readonly<{ refresh: () => void; readAt: number | null; current: () => Promise<T | null> }>;

export type Held<T> = Readonly<{ connectionKey: string; view: PollView<T>; readAt: number | null }>;

export type Latest<T> = { read: PollRead<T>; isEmpty: IsEmpty<T>; connection: ViewConnection | null; held: Held<T>; maxWaitMs: (() => number) | undefined; start: Held<T>; keep: boolean };

/** A read the poll is given: the client's reads name their path, which is where the tab keeps the answer; a read with none is not kept. */
export type PollRead<T> = ((signal: AbortSignal) => Promise<Answer<T>>) & Readonly<{ path?: string }>;

/** The answer of a read that failed. */
export type FailedAnswer<T> = Extract<Answer<T>, { ok: false }>;

/** Whether a good answer is nothing here. */
export type IsEmpty<T> = (data: T) => boolean;

/** What the held-view poll run is started with: whether it runs, repeats and the connection it reads. */
export type UsePollRunRequest<T> = Readonly<{ enabled: boolean; repeat: boolean; connectionKey: string; latest: { current: Latest<T> }; setHeld: Dispatch<SetStateAction<Held<T>>>; setPoller: (running: Poller<T> | undefined) => void }>;

/** What a held-view poll is started with: the latest read, where a held view goes, and the connection it is for. */
export type HeldPollRequest<T> = Readonly<{ latest: { current: Latest<T> }; setHeld: Dispatch<SetStateAction<Held<T>>>; connectionKey: string; repeat: boolean }>;

/** What an answer is written into the held view with. */
export type AnswerHeldRequest<T> = Readonly<{ latest: { current: Latest<T> }; setHeld: Dispatch<SetStateAction<Held<T>>>; connectionKey: string; answer: Answer<T> }>;

/** What the current data is read with: the latest read, the poller, and the connection. */
export type CurrentDataRequest<T> = Readonly<{ latest: { current: Latest<T> }; poller: { current: Poller<T> | undefined }; connectionKey: string }>;

/** What the view an answer makes is computed from. */
export type ViewAfterRequest<T> = Readonly<{ before: PollView<T>; answer: Answer<T>; isEmpty: IsEmpty<T>; connection: ViewConnection | null }>;
