/** The verdict of a messaging check: its exit code, and the lines it prints. */
export type Verdict = { exitCode: number; lines: string[] };

/** A judgement of some files or milestones: whether one failed, and the lines that say so. */
export type Judged = { failed: boolean; lines: string[]; };

/** What a check is run on: the project or host root, the host file when there is one, and the ports it reads through. */
export type MessagingCheckInput = { root: string; hostPath?: string; home?: string; uid?: number; exists?: (path: string) => boolean; };

/** The ports a check reads files through: the user the files must belong to, and how a file's presence is found. */
export type CheckPorts = { uid?: number; exists?: (path: string) => boolean; };

/** The user a secret file must belong to, when a test stands in for another. */
export type CheckUid = { uid?: number; };

/** Where a check looks: the project root, and the host file when the check runs on a host. */
export type CheckPlace = { root: string; hostPath?: string; };
