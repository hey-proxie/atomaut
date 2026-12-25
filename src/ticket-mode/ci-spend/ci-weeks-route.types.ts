/** Runs a test inside a state folder it is given. */
export type InState = (stateDirectory: string) => Promise<void>;

/** The weeks view of a ledger that cannot be read: why. */
export type UnreadableWeeks = { unreadable: string };
