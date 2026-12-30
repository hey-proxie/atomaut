// @ts-check
import type { BranchCiRun } from "../../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

export type ReadBranchCi = NonNullable<PoolContext["codeHost"]["readBranchCi"]>;

/** The repositories of one ticket as one read found them: the runs read, and whether every repository answered. */
export type ReadOfRepositories = Readonly<{ read: BranchCiRun[]; readInFull: boolean }>;

/** One repository of a ticket's run, as the read of its workflow runs needs it. */
export type RepositoryRead = Readonly<{ context: PoolContext; entry: Entry; repository: string; readBranchCi: ReadBranchCi }>;

/** What a read of a branch's workflow runs in a repository answered. */
export type RunsRead = Readonly<{ fullName: string; runs: readonly BranchCiRun[] | null }>;
