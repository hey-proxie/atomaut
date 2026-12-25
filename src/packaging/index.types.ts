/** The live-session reads an owner is worked out from: who is running, when each session ended, and what the gate says. */
export type OwnerSessions = { agents: () => string[]; ended: () => Map<string, number>; say: () => void };

/** How one owner reading of a pull request is set up: the open rows the gate read, and the live-session reads. */
export type OwnedOptions = { rows?: unknown[]; io?: OwnerSessions };
