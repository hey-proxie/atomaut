import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The pull requests of a sweep as read: each address to its state, null where it could not be read. */
export type Reads = ReadonlyMap<string, ReviewState | null>;

/** One watched repository and its open pull requests, or null when its list could not be read. */
export type Watch = Readonly<{ repository: string; urls: readonly string[] | null }>;

/** What one sweep reads: the board, the queue, the signals the last sweep wrote, the pull requests read, and the keys of the runs the queue already explains. */
export type Sweep = Readonly<{ context: PoolContext; queue: Queue; last: readonly BoardSignal[]; reads: Reads; explained: ReadonlySet<string> }>;

/** Whether a pull request's address is one a read covered. */
export type CoverTest = (url: string) => boolean;

/** The stalls signals of a test board's pool context, and the state folder they are kept in. */
export type BoardSetup = { ctx: PoolContext; stateDir: string };

/** A test's board world: the pull requests, their states and queue entries, and what else differs from a ready board. */
export type World = {
  urls: string[] | null; states: Record<string, ReviewState | null>; entries: Entry[]; reviewerOn: boolean; feedback?: Record<string, PullFeedback | null>;
  timeouts?: { run: number; pull: number }; repositories?: () => Promise<readonly string[]>;
  control?: string[]; rejects?: string; moves?: Readonly<Record<string, string>>;
};
