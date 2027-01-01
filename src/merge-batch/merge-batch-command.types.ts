import type { BranchCiRun } from "../plugins/contracts/code-host.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";

/** The two reads of the code host the measurement makes, and no write. */
export type QueueHost = Readonly<{
  /** The head branch of each of the newest `merge_group` runs of `repository`. THROWS when the read is refused. */
  queueBranches: (repository: string) => readonly string[];
  /** Every run on `branch` of `repository` with its jobs, or null when they could not be read. */
  branchRuns: (repository: string, branch: string) => Promise<readonly BranchCiRun[] | null>;
}>;

/** What the command reads and writes, which a test stands in for. */
export type Seams = Readonly<{ out: (line: string) => void; stateDir: () => string; days: (stateDirectory: string) => DayCache; host: () => Promise<QueueHost> }>;

/** What the merge groups are read of, and where a refused read is said. */
export type Reading = Readonly<{ host: QueueHost; seams: Seams }>;

/** What the arguments ask for: whether the code host is left alone, and the state folder named, if one is. */
export type Asked = Readonly<{ isOffline: boolean; stateDirectory: string | undefined }>;
