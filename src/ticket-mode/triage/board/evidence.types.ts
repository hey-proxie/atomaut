/** Types of `evidence.ts`. */
import type { PullMerge } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Repository } from "../triage.types.ts";

export type EvidenceAsk = Readonly<{
  repositories: readonly Repository[];
  readPullMerge: (url: string) => Promise<PullMerge | null>;
  /** The commit that merged pull request `number` into the repository, with the files it changed, or nothing when its history names none. */
  pullCommit: (repository: Repository, number: number) => Promise<string>;
  /** The ticket `key`, or null when the tracker has none. */
  readTicket: (key: string) => Promise<Readonly<{ title: string; description: string }> | null>;
  fileAt: (repository: Repository, path: string) => Promise<string | null>;
}>;
