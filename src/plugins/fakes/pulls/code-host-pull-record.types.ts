import type { ClosedCommit } from "../../contracts/code-host/pull-reads.types.ts";
import type { PullRecord } from "../../contracts/code-host-pull-record.types.ts";

/** What the fake needs of a pull request it holds: the fields a `FakePull` has. */
export type HeldPull = Readonly<{
  repository: string; number: number; state: "open" | "merged" | "closed"; base: string; head: string; files: readonly string[]; body?: string;
  closedWork: Readonly<{ branch?: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete?: boolean }> | null;
  record: Partial<PullRecord> | null;
}>;
