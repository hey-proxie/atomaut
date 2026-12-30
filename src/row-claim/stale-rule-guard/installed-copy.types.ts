/** One file of a GitHub comparison: its status, and the files it changed. */
export type CompareResult = { status: string; files: string[]; };

/** Asks GitHub how a commit compares with `main`, or null when it cannot tell. */
export type CompareWithMain = (sha: string) => CompareResult | null;

/** The installed copy's entry, commit and package root, and the question for GitHub. */
export type InstalledStaleInputs = { entry: string; sha: string | null; packageRoot: string; compare?: CompareWithMain; };

/** A moved installed copy: its entry, commit and package root, and what GitHub said of the comparison. */
export type MovedRuleInputs = { entry: string; sha: string; packageRoot: string; result: CompareResult; };

/** Where an installed copy of the rule lives: whether it is installed, the commit it was built from, and its package root. */
export type InstalledLayout = { installed: boolean; sha: string | null; packageRoot: string | null; };
