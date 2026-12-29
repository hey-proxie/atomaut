import type { MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** What a pull request's findings are saved from: the pool, the ticket, the blocker it is for, the pull request's address, and what it found. */
export type FindingsSave = { ctx: PoolContext; key: string; blocker: string; url: string; found: MergedFindings };
