/** The names at a tree's root, as the one Region reader takes them: the root files and the root folders. */
export type TreeRoot = Readonly<{ rootFiles: Set<string>; rootDirs: readonly string[] }>;

/** Runs one git command in the tree, with its arguments, and gives its output. */
export type GitRun = (arguments_: string[]) => string;
