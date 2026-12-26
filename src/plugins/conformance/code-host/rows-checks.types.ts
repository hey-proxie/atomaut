/** Types of the conformance checks of the optional rows group. */

/** A read or a write of the rows, called with no argument: it answers, or throws when the run is refused. */
export type RowsCall = () => unknown;

/** An asynchronous read or write of the rows, called with no argument: it resolves, or rejects when the run is refused. */
export type RowsAsyncCall = () => Promise<unknown>;
