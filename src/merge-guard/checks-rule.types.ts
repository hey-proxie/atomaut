/** The contexts a head still owes a run: those that never ran, and those still running. */
export type OutstandingContexts = { neverRan: string[]; unfinished: string[]; };
