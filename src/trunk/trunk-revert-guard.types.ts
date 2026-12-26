/** What the guard asks of git in the checkout it is started in. Both THROW where git fails. */
export type GuardGit = Readonly<{ fetchOrigin: () => void; git: (commandArguments: string[]) => string }>;

/** A merge's two parents: `p1` is the branch it merged into, `p2` the branch it brought in. */
export type MergeParents = { p1: string; p2: string; };

/** What the merge deleted, and which of those the branch's own non-merge commits touched. */
export type DeletionEvidence = { deletedPaths: string[]; branchTouchedPaths: Set<string>; };
