/** A checkout: the parents of `HEAD` it holds now and after a fetch (none when the fetch fails), and each path the merge changes with git's letter for how. */
export type MemoryCheckout = Readonly<{ parents: number; afterDeepen?: number; changes?: readonly (readonly [string, string])[] }>;
