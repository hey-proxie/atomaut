/** The class of a Done-when item that no engineer can finish from claim to merge. */
export type UnfinishableClass = "future-time" | "seat-act" | "row-outcome" | "post-merge-act";

/** A Done-when item that cannot be finished, with its class, the phrase that said so, and the rows it waits on. */
export type UnfinishableItem = { text: string; kind: UnfinishableClass; evidence: string; rows: number[]; };

/** What the row already carries as data. `blockedBy` and `labels` are the filing's own arguments, which the body cannot hold. */
export type RowDeclarations = { blockedBy?: readonly number[]; labels?: readonly string[]; };

/** The filing clock and the row's declared data, as a filing gives them. */
export type FilingOptions = { now?: Date; declared?: RowDeclarations; };

/** The function that puts back the stderr writer a test replaced. */
export type RestoreStderr = () => void;

/** The outcome of a filing a test attempted and the refusal stopped: its exit status and what was said. */
export type RefusedAttempt = { status: number; said: string; };

/** The outcome of a filing a test attempted and that was not refused: what was said. */
export type AttemptOutput = { said: string; };
