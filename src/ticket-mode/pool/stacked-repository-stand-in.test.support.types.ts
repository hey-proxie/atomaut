/** The files of a repository: each path with its text. */
export type Files = Readonly<Record<string, string>>;

/** A commit of the stand-in: its parents, and the files it holds. */
export type Commit = Readonly<{ parents: readonly string[]; files: Files }>;

/** A git command the stand-in answers, given the arguments after `git`. */
export type Command = (arguments_: readonly string[]) => string;

/** A file the stand-in writes, with its text. */
export type Write = Readonly<{ file: string; text: string }>;

/** The blocker's branch and the ticket's own. */
export type Branches = Readonly<{ blocker: string; own: string }>;

/** The files a merge gives, and the paths both sides changed differently since the base. */
export type MergedFiles = { files: Files; conflicts: string[] };
