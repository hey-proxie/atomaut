import type { cloneOfKey } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import type { recordRemoval } from "../../worktree/worktree-removal.ts";
import type { defaultExec, defaultRun } from "../claim-runners-and-vocabulary.ts";
import type { Tracker } from "../claim-runners-and-vocabulary.types.ts";
import type { declineRow } from "../claim-writes/claim-release-and-decline.ts";

/** The worktree flags of a claim: its branch and its worktree path, each when given. */
export type TreeFlagPaths = { branch?: string; worktree?: string; };

/** The flags a claim is refused over: the branch, the worktree and the adopt flag, each when given. */
export type ClaimTreeFlags = TreeFlagPaths & { adopt?: string; };

/** The adopt flag of a claim with the branch and worktree it names. */
export type AdoptFlags = TreeFlagPaths & { adoptFlag?: string; };

/** The tools a tree's install and readiness probe use: a command runner and a path check. */
export type TreeProbeTools = { exec: typeof defaultExec; exists: (path: string) => boolean; };

/** A command that failed: whatever it wrote to its error and output streams, and its message. */
export type FailedCommand = { stderr?: unknown; stdout?: unknown; message?: unknown; };

/** The tree a claim created in this call: its branch and worktree, and whether the branch is kept when it is removed. */
export type CreatedWorktree = { branch: string; worktree: string; keepBranch?: boolean; };

/** One line of the removal log for a tree this call created, with the removal's own reads and writes. */
export type CreatedTree = { path: string; branch: string; caller: string; reason: string; };

/** What removing a tree this call created takes: whether the branch stays, and the runner and the log writer. */
export type CreatedTreeRemoval = { keepBranch: boolean; run: typeof defaultRun; record: typeof recordRemoval; };

/** The inputs of a claim that threw after its tree was made, so the claim can be undone in the same call. */
export type TakenBack = {
  issueNumber: number; mySession: string; branch: string; worktree: string; run: typeof defaultRun; tracker: Tracker;
  release: typeof declineRow; landed: string[]; keepBranch: boolean;
};

/** The inputs of the label release that undoes a claim: the row, the session, the runner, the tracker and the decline. */
export type LabelRelease = Pick<TakenBack, "issueNumber" | "mySession" | "run" | "tracker" | "release">;

/** The clone option of a claim in a keyed tracker: the function that finds its clone. */
export type CloneOfOption = { cloneOf?: typeof cloneOfKey; };

/** Where a keyed claim's worktree is made from: the clone's path, the refusal why there is none, or the process's own checkout. */
export type ClaimClone = "own checkout" | { clone: string; } | { refusal: string; };

/** The facts an implicit adoption is read from: the tree, the asking session, and how each is found out. */
export type ImplicitAdoptionFacts = {
  worktree: string; mySession: string; exists: (path: string) => boolean;
  owner: (worktree: string) => string | null; predecessorGone: (session: string) => boolean | null;
  clean?: (worktree: string) => boolean;
};
