// @ts-check

import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { OpenPull } from "./pool-base-merge/kept-reads.types.ts";

/** What the sweep of kept pull requests merges into their bases. */
export type KeptMergeInput = { ctx: PoolContext; key: string; latest: Entry; open: readonly OpenPull[] };

/** A kept pull request with its listings. */
export type KeptListingInput = { ctx: PoolContext; entry: Entry; pull: OpenPull; listings: Promise<void>[] };
