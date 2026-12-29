/** A read the caller hands over, run once and answering a value of type T. */
export type ReadAction<T> = () => T;

/** The read failure that answers every later read in this process: the refusal, or `null` while no read was refused for the token. */
export type ProjectRefusalState = { unreadable: Error | null; };
