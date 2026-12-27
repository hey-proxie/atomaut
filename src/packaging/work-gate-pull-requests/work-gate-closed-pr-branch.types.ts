/** One pull-request read the fake code host records: the branch it was asked for and the page limit it was given. */
export type PullsReadCall = { branch: string; limit: number };

/** The tree the previous holder left, and the account stamped on it, if any. */
export type TreeHost = { treeDir: string; owner: string | null };

/** The git answers the fake `exec` gives, both optional. */
export type GitAnswers = { status?: string; ahead?: string };

/** One call the fake `exec` records: its command, its arguments and the directory it ran in. */
export type RanCall = { cmd: string; args: string[]; cwd: string };

/** The options the fake `exec` is given: the directory the command runs in. */
export type ExecOptions = { cwd: string };
