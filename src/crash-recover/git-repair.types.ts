/** The answer of one git command: whether it succeeded, and what it printed. */
export type GitAnswer = { ok: boolean; out: string };

/** Runs a git command in a checkout folder, and answers with its success and output. */
export type Git = (cwd: string, commandArguments: string[]) => GitAnswer;

/** What the repair of one checkout did: the files moved aside, whether the refetch worked, and the connectivity check. */
export type GitRepair = { checkout: string; moved: number; fetched: boolean; fsck: "clean" | "failed" | "skipped" };

/** The checkout to repair, its git runner, and the folder its empty files are moved into. */
export type GitRepairRequest = { checkout: string; git: Git; aside: string };

/** The `.git` folder whose empty files are moved aside, the files, and the folder they go to. */
export type MoveAsideRequest = { gitDirectory: string; files: string[]; aside: string };

/** Decides whether a name under a `.git` folder is one of the files a repair takes. */
export type EntryFilter = (name: string) => boolean;
