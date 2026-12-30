/** A page of changed files as GitHub gives it: its paths, and whether another page follows. Any other shape is not a page. */
export type FilesPage = { nodes: { path: string }[]; pageInfo: { hasNextPage: boolean; endCursor?: unknown } };

/** The changed files of a pull request: the paths read, and whether every page was read. */
export type ChangedFiles = { paths: string[]; complete: boolean };
