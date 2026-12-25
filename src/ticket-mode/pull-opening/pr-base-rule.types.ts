/** Reads the default branch of the repository, which starts a `git`, so it is asked only when needed. */
export type DefaultBranchReader = () => string;
