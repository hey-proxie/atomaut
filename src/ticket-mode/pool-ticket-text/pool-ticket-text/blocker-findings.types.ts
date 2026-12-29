import type { MergedFindings } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { PassReader } from "../../pool-tracker/merged-description.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A merged pull request of a blocker of a queued run that the run has not learned from: its address and its blocker's key. */
export type MergedBlockerPull = { url: string; blocker: string };

/** The request to record what one merged pull request of a blocker found: the pool's context, the queued run, the pull request and the reader. */
export type FindingRequest = { context: PoolContext; entry: Entry; pull: MergedBlockerPull; read: PassReader<MergedFindings> };

/** What one merged pull request of a blocker found, to be kept for the run of the ticket `key`. */
export type FoundFinding = { context: PoolContext; key: string; pull: MergedBlockerPull; found: MergedFindings };
