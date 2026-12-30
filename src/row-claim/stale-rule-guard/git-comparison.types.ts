/** Runs one `git` command in a checkout and returns what it printed. */
export type GitRunner = (arguments_: string[]) => string;

/** A checkout and the pathspec read in it. */
export type RepositoryFilesOptions = { repoRoot: string; files: string[]; run?: GitRunner; };

/** The options of the unreleased files: the checkout, the pathspec, the release and the reader. */
export type UnreleasedOptions = { repoRoot: string; files: string[]; release: string; run?: GitRunner; };

/** A checkout and its reader, for reads that need no pathspec. */
export type RepositoryRootOptions = { repoRoot: string; run?: GitRunner; };

/** The options of the commits-behind count: the checkout, the pathspec, the reader and the ref to count against. */
export type CommitsBehindOptions = { repoRoot: string; files: string[]; run?: GitRunner; against?: string; };

/** The options of the moved-files read: the checkout, the pathspec, the reader and the ref to compare against. */
export type MovedFilesOptions = { repoRoot: string; files: string[]; run?: GitRunner; against?: string; };
