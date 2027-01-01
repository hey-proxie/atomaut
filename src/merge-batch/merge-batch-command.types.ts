import type { Attempted } from "../lib/attempt.types.ts";
import type { BranchCiRun } from "../plugins/contracts/code-host.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";

/** The three reads of the code host the measurement and the shadow report make, and no write. */
export type QueueHost = Readonly<{
  /** The head branch of each of the newest `merge_group` runs of `repository`. THROWS when the read is refused. */
  queueBranches: (repository: string) => readonly string[];
  /** Every run on `branch` of `repository` with its jobs, or null when they could not be read. */
  branchRuns: (repository: string, branch: string) => Promise<readonly BranchCiRun[] | null>;
  /** The first page of the files pull request `number` changes, or null with no list. THROWS when the read is refused. */
  changedFiles: (repository: string, number: number) => readonly string[] | null;
}>;

/** What the command reads and writes, which a test stands in for. */
export type Seams = Readonly<{ out: (line: string) => void; stateDir: () => string; days: (stateDirectory: string) => DayCache; host: () => Promise<QueueHost> }>;

/** What the merge groups are read of, and where a refused read is said. */
export type Reading = Readonly<{ host: QueueHost; seams: Seams }>;

/** What the arguments ask for: whether the code host is left alone, and the state folder named, if one is. */
export type Asked = Readonly<{ command: "measure" | "shadow"; isOffline: boolean; stateDirectory: string | undefined }>;

/** The stored days, and the repositories they hold. */
export type Stored = Readonly<{ days: DayCache; repositories: readonly string[] }>;

/** One repository to replay, with its host, null when it is left alone, and the runner minutes of one merge group, null when not read. */
export type Replaying = Readonly<{ repository: string; days: DayCache; host: QueueHost | null; perRun: number | null }>;

/** The read of one pull request's files. */
export type FileRead = Readonly<{ number: number; read: Attempted<readonly string[] | null> }>;
