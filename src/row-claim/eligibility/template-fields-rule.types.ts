import type { GhRunner } from "../overlap/claim-b4-eligibility.types.ts";

/** A `rstest run` command that runs agent-org without its config, with the command that adds the config. */
export type CommandCorrection = { command: string; fixed: string; };

/** The lookup of a row's body: the runner the read goes through, and the tracker the row lives in. */
export type IssueBodyLookupOptions = { run?: GhRunner; repo?: string; };
