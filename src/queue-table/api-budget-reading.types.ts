import type { Pool } from "../gh/api-pool.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";

/** The options of reading the API budget: the `gh` runner, which is required in practice. */
export type ApiBudgetOptions = { run?: RowsRun; };

/** The two API pools the table reads: core and GraphQL, each null when it could not be read. */
export type ApiBudget = { core: Pool | null; graphql: Pool | null; };
