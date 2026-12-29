// @ts-check
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { BaseMerge } from "../../pool-settle/pool-outcome.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** What a base merge is remembered as, for one pull request. */
export type RememberInput = { ctx: PoolContext; entry: Entry; url: string; base: string | null; next: BaseMerge };
