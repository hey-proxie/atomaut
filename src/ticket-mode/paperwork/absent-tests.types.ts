/** The files of the pull request's head and the folders at the root of its tree. */
export type HeadTree = Readonly<{ files: ReadonlySet<string>; rootDirs: readonly string[] }>;
