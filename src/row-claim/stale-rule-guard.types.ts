/** Runs one `git` command in a checkout and returns what it printed. */
export type GitRunner = (arguments_: string[]) => string;

/** Says one line of a log. */
export type LogLine = (line: string) => void;

/** One file of a GitHub comparison: its status, and the files it changed. */
export type CompareResult = { status: string; files: string[]; };

/** Asks GitHub how a commit compares with `main`, or null when it cannot tell. */
export type CompareWithMain = (sha: string) => CompareResult | null;

/** The options of the stale-rule check; every one is optional, and the defaults read this checkout. */
export type StaleRuleOptions = {
    repoRoot?: string; entry?: string; run?: GitRunner;
    files?: string[]; compare?: CompareWithMain; log?: LogLine;
};

/** Lists a file's local imports, as the closure walks them. */
export type ImportsReader = (file: string) => string[];

/** The options of the rule closure: the reader of a file's imports, injectable for a test. */
export type RuleClosureOptions = { imports?: ImportsReader; };

/** What `staleRuleReason` read of the caller, and where this module lives, for the checkout's own comparison. */
export type CheckoutPr = Readonly<{ here: string; repoRoot: string | undefined; ruleEntry: string; run: GitRunner | undefined; files: string[] | undefined; log: LogLine; }>;

/** What the comparison with a held release runs over: the root, the pathspec, the caller's reader and logger, and the release. */
export type ReleasePr = Readonly<{ root: string; spec: string[]; run: GitRunner | undefined; log: LogLine; release: string; }>;

/** What a behind-the-release refusal names: the count, the files that moved or the whole pathspec, and the release. */
export type BehindTextPr = Readonly<{ behind: number; moved: string[]; spec: string[]; release: string; }>;

/** The installed copy's entry, commit and package root, and the question for GitHub. */
export type InstalledStaleInputs = { entry: string; sha: string | null; packageRoot: string; compare?: CompareWithMain; };

/** A moved installed copy: its entry, commit and package root, and what GitHub said of the comparison. */
export type MovedRuleInputs = { entry: string; sha: string; packageRoot: string; result: CompareResult; };

/** Where an installed copy of the rule lives: whether it is installed, the commit it was built from, and its package root. */
export type InstalledLayout = { installed: boolean; sha: string | null; packageRoot: string | null; };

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

/** A checkout's unreleased-note inputs: its root, the pathspec, the reader and the logger. */
export type UnreleasedNoteInputs = { root: string; spec: string[]; run?: GitRunner; log: LogLine; };

/** The inputs of a checkout compared without a release: its root, the pathspec, the reader and the logger. */
export type WithoutReleaseInputs = { root: string; spec: string[]; run?: GitRunner; log: LogLine; };
