/** An open row, as the REST issues listing returns it (`number`, `labels` as `{name}`, `body`). */
export type OpenRow = { number: number; labels?: { name: string; }[]; body: string | null; repo?: string; };

/** An open pull request in the shape `lookupOpenPrFiles` returns, narrowed to what the count reads. */
export type OpenPr = { number: number; files: string[]; changedFiles?: number; closes?: number[]; repo?: string; repoKey?: string; };

/**
 * THE THREE READS, each `null` when it could not be made -- INCONCLUSIVE, never "nothing there".
 * `treeFiles` is every tracked file of the code repository a Region key names (`""` is the first's).
 */
export type BlastReads = {
  treeFiles: (key: string) => string[] | null;
  openRows: () => OpenRow[] | null;
  openPrs: () => OpenPr[] | null;
};

/** The numbers of one Region: the files it expands to, and the open rows and pull requests that share a file with it. */
export type BlastRadius = {
  /** Files the Region expands to: the count of what could be listed, which is a FLOOR when `filesComplete` is false (a directory's tree failed to read). */
  files: number;
  filesComplete: boolean;
  /** The open rows (`#n`) and pull requests (`PR #n`) that share a file with it: what could be read, a FLOOR when `overlapsComplete` is false. */
  overlaps: string[];
  overlapsComplete: boolean;
};

/**
 * What the filing does with a reading: refuse, or go on. `note` is the sweep's line, printed after the row is filed; `warning` says the
 * measurement could not be completed, printed before.
 */
export type BlastVerdict = { refusal: string | null; note: string | null; warning: string | null };

/** The files that a Region's entries expand to, and whether every directory's tree could be read. */
export type ExpandedFiles = { files: Set<string>; complete: boolean; };

/** Runs `gh` with a command and its arguments, and gives its output. */
export type RunCommand = (command: string, commandArguments: string[]) => string;

/** Runs `gh` with the given arguments, and gives its output. */
export type GhRun = (commandArguments: string[]) => string;

/** The code repositories, each with its Region key, and the tracker repositories whose rows are read. */
export type GhDeclaration = { code: readonly { key: string; repo: string; }[]; tracker: readonly { repo: string; }[]; };

/** What `treeFilesForKey` reads: a Region key, the code repositories, and `gh`. */
export type TreeFilesForKeyInput = { key: string; code: readonly { key: string; repo: string; }[]; gh: GhRun; };

/** What `treeFilesOrNull` reads: a repository, and `gh`. */
export type TreeFilesOfRepositoryInput = { repo: string; gh: GhRun; };

/** What `openRowsAcross` reads: the tracker repositories, and `gh`. */
export type OpenRowsAcrossInput = { tracker: readonly { repo: string; }[]; gh: GhRun; };

/** What `appendOpenRows` reads: a tracker repository, whether it is the first (home) one, and `gh`. */
export type AppendOpenRowsInput = { repo: string; home: boolean; gh: GhRun; };

/** A row a test files as an open row: its number, its Region, its labels, and its repository when it is not the primary one. */
export type RowInput = { number: number; region: string; labels?: string[]; repo?: string };

/** The answers the test reads give: the tree, the open rows and the open pull requests, each marked unread when it could not be read. */
export type ReadsInput = { tree?: string[]; treeUnread?: boolean; rows?: OpenRow[]; rowsUnread?: boolean; prs?: OpenPr[]; prsUnread?: boolean; };

/** Runs a filing, and gives its exit code. */
export type CodeRun = () => number;
