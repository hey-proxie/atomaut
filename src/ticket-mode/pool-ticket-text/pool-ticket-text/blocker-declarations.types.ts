import type { MergedDescription } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { PassReader } from "../../pool-tracker/merged-description.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A merged pull request of a blocker whose declaration a run has not recorded: its address, its blocker's key and how many pull requests that blocker links. */
export type UndeclaredPull = { url: string; blocker: string; pullCount: number };

/** The request to record what one merged pull request of a blocker declared: the pool's context, the queued run, the pull request and the reader. */
export type DeclarationRequest = { context: PoolContext; entry: Entry; pull: UndeclaredPull; read: PassReader<MergedDescription> };
