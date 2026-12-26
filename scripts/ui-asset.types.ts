/** Where a release tag is read: the repository's folder, and what answers for git. */
export type TagReadOptions = { cwd?: string; asked?: TagGit };

/**
 * What finding a release tag asks git of the repository at `cwd`. A question git cannot answer throws.
 * `src/packaging/ui-asset/ui-asset-git-memory.test.support.ts` answers the same from memory, and `src/packaging/ui-asset/ui-asset-git.e2e.test.ts` holds the two to one list of cases.
 */
export type TagGit = Readonly<{
  /** The commit `sha` names. */
  commitOf: (sha: string, cwd: string) => string;
  /** Each commit a tag starting with `v` names, with its first parent, which is empty for a first commit. */
  taggedCommits: (cwd: string) => readonly TaggedCommit[];
  /** The tags that name `commit`. */
  tagsAt: (commit: string, cwd: string) => readonly string[];
}>;

/** A commit that a tag names, with its first parent, which is empty for a first commit. */
export type TaggedCommit = { commit: string; firstParent: string };

/** The two files a pack writes: the tarball and its checksum. */
export type PackedFiles = { tarball: string; checksum: string };
