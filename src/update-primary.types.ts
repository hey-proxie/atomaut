import type { PrimaryToUpdateSeams } from "./checkout/primary-to-update.types.ts";

/** Runs a git command in a checkout and returns its output. */
export type GitRunner = (commandArguments: string[]) => string;
/** Runs `argv` in a checkout; throws on a non-zero exit. */
export type ToolRunner = (root: string, argv: string[]) => void;
/** Lists the paths a range of commits touched, within a pathspec. */
export type ChangedPaths = (range: string[], pathspec: string[]) => string[];
/** The seams `updatePrimary` takes, each defaulted to the real one. */
export type UpdatePrimaryOptions = { run?: GitRunner; runAt?: ToolRunner; changed?: ChangedPaths; };
/** What names the primary and moves it: the command's seams, and `moves` for the options of the root named. */
export type MoveSeams = Pick<PrimaryToUpdateSeams, "argv" | "env" | "cwd" | "git"> & { moves?: (root: string) => UpdatePrimaryOptions };
/** The commit a checkout moved from and to. */
export type MovedCommits = { before: string; sha: string; };
/** The fields of the build stamp that are read; each is checked before use. */
export type BuildStamp = { sha?: unknown; outputs?: unknown; };
/** The shape of a failed child process, read for its exit status. */
export type ChildFailure = { status?: number };
/**
 * `dirty` is the TRACKED paths with uncommitted changes, `behind`/`ahead` the commits `origin/main` has that HEAD lacks and the reverse.
 */
export type PrimaryDrift = {sha: string, originSha: string, behind: number, ahead: number, dirty: string[]};
