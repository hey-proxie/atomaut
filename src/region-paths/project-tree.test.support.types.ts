/** A repository as the two Region readers see it: the tracked paths, and whether a commit holds them. It has no `origin/main`. */
export type ProjectTree = { tracked: readonly string[]; committed: boolean };
