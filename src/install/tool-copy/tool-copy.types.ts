/** The repository a commit is read from, and the commit itself: the mirror or the copy's own checkout. */
export type CopyCommit = { repo: string; commit: string };

/** The folder that is compared: the agent-org home's `tool` folder, which holds `current`. */
export type CompareTarget = Readonly<{ tool: string }>;

/** One copy to judge by its ancestry: its tool, the copy's root and its version, and the installed version and its source commit. */
export type AncestryCase = Readonly<{ tool: string; copyRoot: string; copy: string; installedName: string }>;
