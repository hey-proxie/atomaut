/** The live-session reads an owner is worked out from: who is running, when each session ended, and what the gate says. */
export type OwnerSessions = { agents: () => string[]; ended: () => Map<string, number>; say: () => void };

/** How one owner reading of a pull request is set up: the open rows the gate read, and the live-session reads. */
export type OwnedOptions = { rows?: unknown[]; io?: OwnerSessions };

/** A ready-row order as `decide` returns it: the cause it is filed under and the row it names. */
export type ReadyRowOrder = { cause: string; subject: string };

/** One row as `offeredByShare` returns it: only its number. */
export type OfferedRow = { number: number };
