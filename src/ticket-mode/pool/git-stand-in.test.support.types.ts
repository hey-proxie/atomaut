/**
 * What one checkout holds. Refs are named in full (`refs/heads/x`, `origin/develop`), each with its commit.
 * `committed` is what `HEAD` changed beyond a base, `status` the entries of `status --porcelain=v1 -z` (a rename's is its new path, a NUL and its old one), `files` what the default branch tracks,
 * `conflicts` the files a dry merge finds in conflict, `merge` how a real merge fails, and `pushRefused` what the remote says to a push.
 */
export type Repository = Readonly<{
  head: string; branch: string; base?: string; refs?: Readonly<Record<string, string>>; committed?: readonly string[]; status?: readonly string[];
  files?: Readonly<Record<string, string>>; conflicts?: readonly string[]; merge?: Readonly<{ unmerged: readonly string[] }>; pushRefused?: string;
}>;

/** One command and what it was asked: the whole of its arguments, for the error, and the repository that answers. */
export type Ask = Readonly<{ repository: Repository; commandArguments: readonly string[] }>;

/** The answer of one form of command, told by how it starts; undefined leaves it to be refused. */
export type Read = (ask: Ask) => string | undefined;

/** What a failed command printed on each stream. */
export type FailureOutput = Readonly<{ stderr?: string; stdout?: string }>;

/** The checkout a folder holds, or undefined for a folder that is no repository. */
export type RepositoryAt = (cwd: string) => Repository | undefined;
