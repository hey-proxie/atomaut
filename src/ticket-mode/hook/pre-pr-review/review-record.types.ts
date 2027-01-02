/** The fingerprint of each changed file's own patch against the merge base, by the file's path. */
export type Files = Readonly<Record<string, string>>;

/** One checkout as it stands: its branch and commit, the tree its working files make, and what the commit and that tree each change. */
export type CheckoutContent = Readonly<{ branch: string; commit: string; tree: string; head: Files; working: Files }>;

/** Every checkout of the run, by its folder. */
export type Content = Readonly<Record<string, CheckoutContent>>;

/** The files of one checkout that the last review did not see as they stand. */
export type Unreviewed = Readonly<{ folder: string; files: readonly string[] }>;

/** What the gate knows when it judges a push: the run's checkouts now, and the folder the command runs in. */
export type GateNow = Readonly<{ content: Content | null; cwd: string | undefined }>;
