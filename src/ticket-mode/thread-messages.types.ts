import type { GithubCallCounts } from "../plugins/contracts/call-counts.types.ts";
import type { Ticket } from "../plugins/contracts/tracker-records.types.ts";
import type { BoardLoadView } from "./board-load/board-load.types.ts";
import type { Json } from "./board-routes/local-http.types.ts";
import type { EventSourceRow } from "./change-hints/event-source.types.ts";
import type { BlockingSite } from "./instance-health/blocking-ledger.types.ts";
import type { HealthFigures } from "./instance-health/health-figures.ts";
import type { LoopReading } from "./instance-health/loop-delay.types.ts";
import type { Pool } from "./pool/pool.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { UpdateView } from "./read-routes.types.ts";

/**
 * Everything a read takes from the board thread, as of `at` (ms since the epoch): the queue, the pool's readings, the terminal address (worked out on the board thread, so the
 * request thread never asks the exposure), the update, and the board thread's own loop reading and the spawns that held it. The board thread owns the queue; the request thread only reads it, from the latest snapshot.
 */
export type BoardSnapshot = Readonly<{
  queue: Queue;
  held: ReturnType<Pool["held"]> | null;
  pullReviews: Record<string, string>;
  claimWarning: string | null;
  hostAlerts: ReturnType<Pool["hostAlerts"]>;
  reviewerState: ReturnType<Pool["reviewerState"]> | null;
  terminal: string | null;
  update: UpdateView;
  loop: LoopReading;
  blocking: readonly BlockingSite[];
  /** The rolling health figures (A11-363), worked out on the board thread; null from a board thread that keeps none. */
  figures: HealthFigures | null;
  /** The code host's count of its calls to GitHub (A11-365), null for a host that counts none. */
  githubCalls: GithubCallCounts | null;
  /** The board's own load (HEY-274), null from a board thread that does not measure it. */
  load: BoardLoadView | null;
  /** Each repository's source of change hints (HEY-287), null before the board thread knows them. */
  eventSources: readonly EventSourceRow[] | null;
  at: number;
}>;

/**
 * A board's copies of some tickets, and of their latest claims: null where it has none. The request thread's are the page's, since it answers the lists,
 * and a queue route queues the page's copy of a ticket, so the copies travel with each forwarded write.
 */
export type KnownCopies = Readonly<{ tickets: readonly (readonly [string, Ticket | null])[]; claims: readonly (readonly [string, string | null])[] }>;

/** The copies of tickets and claims a board keeps (`ReadBoard.known`). */
export type Known = { tickets: Map<string, Ticket>; claims: Map<string, string> };

/** A request the request thread does not answer itself, forwarded whole. `query` is its search string. */
export type CallMessage = Readonly<{ kind: "call"; id: number; method: string; path: string; body: Json; query: string; known: KnownCopies }>;

/**
 * What the request thread tells the board thread: a forwarded request, that it listens, or that a read used the terminal address, which the board thread then works out again
 * (the exposure is asked when a page reads it, as it always was, and never while a read waits).
 */
export type ToBoard = CallMessage | Readonly<{ kind: "listening"; port: number }> | Readonly<{ kind: "terminal" }>;

/** The fields of a changed queue (HEY-660): those that changed, and the names of those the request thread already has. */
export type QueueParts = Readonly<{ changed: Partial<Queue>; kept: readonly (keyof Queue)[] }>;

/** A snapshot as it is posted (HEY-274): without its queue when that is the one the thread was last sent, and with only its changed fields when it is another, since a copy of the whole queue holds the board thread as it is made. */
export type SnapshotPost = Omit<BoardSnapshot, "queue"> & Readonly<{ queue?: Queue; queueParts?: QueueParts }>;

/**
 * What the board thread tells the request thread: a new snapshot, the answer to a forwarded request, or to stop. On `stop` the request thread ends, and its exit handler kills the checks it
 * started: a worker's exit handlers do not run when the instance exits, so without it a stopped instance would leave its checks running.
 */
export type ToRequests = Readonly<{ kind: "snapshot"; snapshot: SnapshotPost }> | Readonly<{ kind: "answer"; id: number; status: number; value: unknown; known: KnownCopies }> | Readonly<{ kind: "stop" }>;
