/** Runs `git` with `commandArguments` in `cwd`, throwing on a non-zero exit; the script's is `execFileSync`, a test's the same against a local repository. */
export type Git = (commandArguments: readonly string[], cwd: string) => string;

/** What the stand-ins are written from: the eval's record folder, the clones by name, the worker's folder and branch, and the reviewer's command. */
export type StandInsRequest = { record: string; clones: Readonly<Record<string, string>>; folder: string; branch: string; reviewer: readonly string[] };

/** The paths the offline environment points the worker at: its stand-ins, its gh configuration and the host file it must not read. */
export type OfflinePaths = { standIns: string; ghConfig: string; noHost: string };

/** The commit a clone is made at: the source it is copied from, the commit it checks out, the origin it names and the clone's directory. */
export type CloneAtRequest = { source: string; sha: string; origin: string; clone: string };
