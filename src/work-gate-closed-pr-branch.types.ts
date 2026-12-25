/** One pull-request read the fake code host records: the branch it was asked for and the page limit it was given. */
export type PullsReadCall = { branch: string; limit: number };

/** A row as the offer checks see it: only its number matters. */
export type NumberedRow = { number: number };

/** An order the gate makes about a row whose branch has only closed pull requests, with the branches it replaces. */
export type RowOrder = { session: string; cause: string; causeKey: string; prompt: string; replaces?: { branch: string; head: string }[] };

/** The tree the previous holder left, and the account stamped on it, if any. */
export type TreeHost = { treeDir: string; owner: string | null };

/** The git answers the fake `exec` gives, both optional. */
export type GitAnswers = { status?: string; ahead?: string };

/** One call the fake `exec` records: its command, its arguments and the directory it ran in. */
export type RanCall = { cmd: string; args: string[]; cwd: string };

/** The options the fake `exec` is given: the directory the command runs in. */
export type ExecOptions = { cwd: string };
