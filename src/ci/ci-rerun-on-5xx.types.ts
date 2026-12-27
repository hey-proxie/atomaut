/** The tick's decision on one red job: `rerun` once, or leave it to the owner, with the reason written. */
export type Rerun5xxDecision = { action: "rerun" | "owner"; reason: string };
/** A red job as the 5xx decision reads it: its log, its conclusion and whether this head was rerun already. */
export type RerunJob = { log: string; conclusion: string | null; rerunsOnThisHead: boolean };
