/** A look-up of a commit in a memory repository: the commit's sha, or nothing when it is not there. */
export type MemoryLookup = () => string | undefined;
