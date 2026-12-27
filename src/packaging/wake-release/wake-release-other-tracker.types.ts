import type { performRelease } from "../../wake/ci-class-and-spares/claim-releases.ts";

/** The request a stalled row's release is made with: the row, its holder, and the branch and worktree to free. */
export type ReleaseRequest = Parameters<typeof performRelease>[0];
/** The seams a release is given: the herdr runner, the git and gh readers, the clock and the rest. */
export type ReleaseDependencies = Parameters<typeof performRelease>[1];
/** A tracker clone the host reports. */
export type CloneReading = { clone: string };
/** The host's answer when there is no tracker clone, with the reason. */
export type CloneRefusal = { refusal: string };
/** The options of a fake release host: the labels per repository, the checkouts whose origin holds the branch, and the clone answer. */
export type ReleaseHostOptions = {
  labels?: Record<string, string[] | null>;
  onOrigin?: string[];
  clone?: CloneReading | CloneRefusal;
};
/** One command the fake host ran through `exec`. */
export type ExecCall = { cmd: string; args: string[]; cwd: string };
/** One `git` command the fake host ran, with the directory it ran in. */
export type GitCall = { dir: string; args: string[] };
/** The worktree a kept tree is recorded with. */
export type KeptWorktree = { worktree: string };
