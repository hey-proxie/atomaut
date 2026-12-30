import { type CiRun, type CodeHost } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";

/**
 * What a read of events is given: the code host's reads, the tracker's, and the text `fleet job status <id> --json` prints (it THROWS when the program fails, cannot start or runs out of time). Every read is handed in through these seams, so a test answers them and the board supplies the real ones. The code host's reads are synchronous (its contract), so they cannot be cut here; its own `gh` timeout bounds them.
 */
export type WaitSeams = Readonly<{
  codeHost: Pick<CodeHost, "readPullState" | "readReviewState" | "readCiRun" | "readRunArtifacts">;
  /** The time a stuck run is judged at, in milliseconds. `Date.now` when absent. */
  now?: () => number;
  /** Whether the worker has been told a run is stuck, by {@link stuckKey}. False when absent. */
  stuckTold?: (key: string) => boolean;
  source: Pick<TicketSource, "stateTypes" | "pullStates">;
  fleetJobStatus: (id: string) => Promise<string>;
  /** The text `lease list --json` prints, for a lease wait. It THROWS when the program fails, cannot start or runs out of time. Absent where the board has no client to ask. */
  fleetLeases?: () => Promise<string>;
  /** The keys of the run's own tickets: a box on their trial is free for the run. None when absent. */
  ownKeys?: readonly string[];
  /** What the person's session answered to an ask, or null while it has not. It THROWS when the board's record of answers cannot be read. Absent where the board keeps no answers. */
  sessionResult?: (ask: string) => string | null;
  /** Who holds a file the run gave up (HEY-595), or null once the run has it. */
  fileHolder?: (path: string) => string | null;
  /** How long the tracker may take to answer, in milliseconds. {@link READ_TIMEOUT_MS} when absent. */
  readTimeoutMs?: number;
}>;

/** What running the program may be given besides the job: the client's argv prefix (`tickets.fleetCommand`), how long it may run, and the environment it runs in (a test puts a stub client on its `PATH`). */
export type FleetRun = Readonly<{ command?: readonly string[]; timeoutMs?: number; env?: NodeJS.ProcessEnv }>;

/** What each seam of a test answers: a reading, the error it throws, or `absent` for a source that has none. */
export type World = { job?: unknown | Error; run?: CiRun | Error | "absent"; pull?: string | Error; reviews?: ReviewState | Error; ticket?: string | Error | "unknown" | "absent" };

/** A failed read, with the reason it failed. */
export type ReadFailure = { why: string };

/** A pull request's answer in a test: its facts as the seam gives them. */
export type PullSeamAnswer = { pull: unknown };

/** Reads the text of a listing, which may fail. */
export type ListingRead = () => Promise<string>;

/** What a test's tracker lists as a ticket's pull requests, asked at each read. */
export type LinkedPulls = () => Record<string, "open" | "merged" | "closed">;
