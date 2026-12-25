import type { AsyncRowsRun } from "../../plugins/contracts/code-host-rows-facts.types.ts";

/** The runner a GitHub reader or writer starts `gh` through: `run` is injected so a test owns it. */
export type GhRunOptions = { run?: AsyncRowsRun; };
