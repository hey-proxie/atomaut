import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import type { Generated } from "../generated-files/declared.types.ts";
import type { Git } from "../worktree-ready/index.types.ts";

/** Removes an earlier round's files from a run's folder. */
export type ClearRun = () => void;

/** What `stack-base.json` holds. */
export type StackBaseFile = Readonly<{ repo: string; branch: string; sha: string }>;

/** A ref to point, and the commit to point it at. */
export type RefUpdate = Readonly<{ ref: string; sha: string }>;

/**
 * The result of merging a blocker's branch into a run's branch: the commit the stack was at and the commit it is at now, or why it was not made. `conflict`
 * lists the files a merge left unmerged, which the run's worker resolves; any other failure (a fetch, a refused push) is tried again on the next sweep. A merge
 * that pushed says which commit the run's branch moved from and to (`pushed`), so a pull request's head moving with it is not read as a person's push.
 */
export type MergeResult = Readonly<{ ok: true; from: string; to: string; moved: boolean; pushed?: Readonly<{ from: string; to: string }> }> | Readonly<{ ok: false; reason: string; conflict?: readonly string[] }>;

/** The inputs of a merge of a blocker's branch into a run's branch: the git runner, the run's worktree and branch, and the blocker's branch and the stack's base commit. */
export type MergeBaseInput = { git: Git; worktree: string; own: string; base: Pick<StackBaseRecord, "branch" | "sha"> };

/** The inputs of a merge whose result is known: the git runner, the worktree, and the commit the run's branch was at before it. */
export type PushedResultRequest = Readonly<{ git: Git; worktree: string; own: string; base: Pick<StackBaseRecord, "branch" | "sha">; to: string; before: string }>;

/** The inputs of a push of a run's branch that may be refused: the git runner, the worktree, the run's branch, and the commit to put the branch back on. */
export type PushOrRefusalRequest = Readonly<{ git: Git; worktree: string; own: string; before: string }>;

/** The inputs of a check that a commit is already in a run's branch: the git runner, the worktree, and the commit to look for. */
export type MergedInInput = { git: Git; worktree: string; head: string };

/** The result of a merge attempt, the time it was made at, and the board's round cap when its rounds were used up before it. */
export type AfterMergeOptions = Readonly<{ result: MergeResult; now: number; capped?: number }>;

/** The files a merge of a stacked branch conflicted in, and the files its repository declares generated, so a round can say which of them to regenerate. */
export type Conflict = Readonly<{ files: readonly string[]; generated?: readonly Generated[] }>;

/** Runs one git command in a folder of a test, and gives its output. */
export type GitRun = (cwd: string, ...commandArguments: string[]) => string;

/** Where a test commits: the git runner of the folder, and the folder. */
export type CommitContext = { run: GitRun; cwd: string };

/** What a test commits: a file's text, and the commit message. */
export type CommitContent = Readonly<{ text: string; message: string }>;
