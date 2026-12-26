import type { RefusalOutcome } from "../index.types.ts";
import type { Exec } from "./claim-spawner.types.ts";

/** Runs one git command in a directory, and gives its status and output. */
export type GitRun = (arguments_: string[], cwd: string) => ReturnType<Exec>;

/** The directory a claim is launched from, once it is ready. */
export type LaunchedDirectory = { dir: string; };

/** The launch of a claim's worktree: the directory it launches from, or the refusal that says why it cannot. */
export type WorktreeLaunch = LaunchedDirectory | RefusalOutcome;

/** The seams and the layout a launch goes through: the git runner, the path test, the worktrees directory and the primary checkout. */
export type WorktreeLaunchSeams = { exec: Exec; exists: (path: string) => boolean; worktreesDir: string; primary: string; };

/** A tree to create: its git runner, its directory, and the primary checkout the add runs in. */
export type TreeCreation = { git: GitRun; directory: string; primary: string; };

/** A tree to refresh to a detached `origin/main`: its git runner and its directory. */
export type TreeRefresh = { git: GitRun; directory: string; };
