// @ts-check
/** The types of the board's figures sent to a store, as the test stands in for it. */

/** The address a stand-in store listens on. */
export type Listening = { port: number };

/** A run of the board's sends, which says nothing. */
export type Run = () => Promise<void>;
