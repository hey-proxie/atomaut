/** A pull request as the code host returns it: the fields the outside-idle triage reads, by name. */
export type Pr = Record<string, unknown>;

/** The options of one filing tick: `enabled` is the filing flag, on when absent. */
export type TickOptions = { enabled?: boolean };
