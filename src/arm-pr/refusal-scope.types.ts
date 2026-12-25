import type { Pool } from "../gh/api-pool.types.ts";
import type { Run } from "./code-host-reads.types.ts";

/** A refused read: the pull request, the read's own failure message, and the runner to probe with. */
export type RefusalScopeInput = { number: string; failure: string | null; run?: Run; };

/** What a refusal scope is decided from: the pull request, whether the credential's pool refused, and the pool's reading. */
export type RefusalScopeReading = { number: string; poolRefused: boolean; pool: Pool | null; };
