/** A seat the workspace list gives, with its status. */
export type Agent = { label: string; status: string };

/** The project file's declaration, as the test reads and extends it: its trackers. */
export type DeclaredProject = { tracker: { key: string; repo: string; board: { owner: string; number: number } }[] };
