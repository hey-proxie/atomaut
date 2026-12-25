/**
 * The shapes of a worker's declaration, the reading the gate makes of it, and the rows it names: the types, and the one table of declared states.
 */

/** The four states, and nothing else: a fifth is a change to this table AND to the gate's excuse rules, so it is one table. */
export const DECLARED_STATES = Object.freeze(["waiting-ci", "waiting-review", "done", "blocked"] as const);
