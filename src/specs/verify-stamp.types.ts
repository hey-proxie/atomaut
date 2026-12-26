
/** What a stamp reading says: its state, the reasons it is not green, and the repository it is about (`project` names it, for the line that says "no verify declared for <project>"). */
export type VerifyReading = { state: "green" | "red" | "no-verify", reasons: string[], project: string };

/** The exit status of a `verify --check` run and its output; `status` is `null` when there is none. */
export type CheckOutcome = { status: number | null; stdout: string; stderr: string; };

/** Reads a file's text in a checkout, as `readFileSync` does. */
export type ManifestReader = (path: string, encoding: "utf8") => string;

/** The host's declared clones: the checkout of each repository key that has one. */
export type DeclaredCloneHost = { clones?: Readonly<Record<string, string>>; };

/** A declared code repository: its key and the repository it is cloned from. */
export type DeclaredCodeRepository = { key: string; repo: string; };

/** Reads the host's declared clones, as the checkout of each repository that has one is found. */
export type CloneHostReader = () => DeclaredCloneHost;

/** Reads the declared code repositories. */
export type CodeRepositoryReader = () => readonly DeclaredCodeRepository[];

/** Runs a git command in a checkout and returns its output. */
export type GitRunner = (arguments_: string[]) => string;

/** The checkout whose worktrees are listed, the commit the worktree must be at, and the git runner. */
export type WorktreeQuery = { checkout: string; head: string; git: GitRunner; };

/** The verify script a checkout declares, or `null` when it declares none, and the repository's name. */
export type VerifyDeclaration = { script: string | null; project: string; };

/** Where a refusal's body file is, `null` when the caller has none. */
export type RefusalWhere = { bodyFile: string | null; };
