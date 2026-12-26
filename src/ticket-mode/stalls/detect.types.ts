import type { BoardSignal } from "../board-signals/store.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The kinds of target a stall is found on, each with a timeout of its own: a run of the queue, and an open pull request. */
export type StallKind = "run" | "pull";

/** The hours with no new event after which each kind of target is stalled: `tickets.stallTimeoutHours`. */
export type StallTimeouts = Readonly<Record<StallKind, number>>;

/** The newest thing that happened to a target: when, and in words what it was. */
export type LastEvent = Readonly<{ at: number; what: string }>;

/**
 * The last event of each open pull request a run holds, by its address. A pull request the map does not hold is not counted (a board with no reviewer reads none); one it holds as null could not be read, which says nothing of it
 * (a stated unknown, never "nothing happened").
 */
export type PullEvents = ReadonlyMap<string, LastEvent | null>;

/** What a run's stall is read from: the queue, the pull requests' last events, the time now and each kind's timeout. */
export type StallReads = Readonly<{ queue: Queue; pulls: PullEvents; now: number; timeouts: StallTimeouts; transcriptAt?: (entry: Entry) => number | null }>;

/** The time now and the timeout in hours that a last event is held against. */
export type Limit = Readonly<{ now: number; hours: number }>;

/** A pull request a stall is looked for on: its address, the ticket whose run holds it (null for none), and its last event. */
export type PullTarget = Readonly<{ url: string; key: string | null; last: LastEvent }>;

/** What another item says of what it is about, which is enough to tell whether it explains a stall: a board signal and an item of `needs_attention` both have this shape. */
export type Named = Readonly<{ kind: string; key: string | null; reason: string; target?: string }>;

/** What one run came to: its signal (null when it is not stalled), or unknown when a pull request of it could not be read. */
export type RunReading = Readonly<{ signal: BoardSignal | null }> | "unknown";

/** The pull request last events and the timeouts a test overrides for a board, where they are not none and 3 hours. */
export type StallOverrides = Readonly<{ pulls?: PullEvents; timeouts?: StallTimeouts }>;
