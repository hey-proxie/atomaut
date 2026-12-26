/**
 * The types of the close and the lazy-host tests: the counting host a test installs, and the function that counts its rows.
 */

/** Counts the code host's row reads: `loads` gives the count so far; `directory` is the shadow state directory; `restore` puts the host back. */
export type CountingHost = { loads: () => number; directory: string; restore: () => void; };

/** Gives how many times the code host's rows were asked for. */
export type LoadCount = () => number;
