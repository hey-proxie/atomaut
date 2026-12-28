import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { stampWorktree } from "./worktree-owner-program.ts";
import type { recordRemoval } from "./worktree-removal-log.ts";

/** Runs a program and answers what it printed; a test replaces it with a fake. */
export type CommandRun = (command: string, arguments_: string[], options?: { cwd?: string; }) => string;

/** Receives a line of text for stdout or stderr. */
export type TextSink = (text: string) => void;

/** The arguments the carry command reads from its command line. */
export type CarryArguments = { branch: string; carrier: string; reason: string; repositoryRoot: string | undefined; };

/** A carry that did not push: the reason, and the diffstat when the merge had already produced one. */
export type CarryFailure = { reason: string; diffstat?: string; };

/** A carry that merged `origin/main` into the branch and pushed it. */
export type CarriedResult = { carried: true; diffstat: string; };

/** The outcome of one carry: pushed, or refused with its reason. */
export type CarryResult = CarriedResult | (CarryFailure & { carried: false; });

/** The state a detached carry works from: the checkout, the branch, the scratch directory and the injected steps. */
export type DetachedCarry = { repositoryRoot: string; branch: string; directory: string; run: CommandRun; stamp: typeof stampWorktree; };

/** The removal-log line a scratch tree's removal starts from. */
export type ScratchRemovalLine = { path: string; caller: string; reason: string; };

/** The outcome of deleting a scratch tree: removed, or failed with the detail. */
export type ScratchRemoval = { event: "removed" | "failed"; detail?: string; };

/** The open PR number of a branch, or the failure that stopped the lookup. */
export type PullLookup = { prNumber: number | null; } | { failure: string; };

/** The options of the PR note: why the carry happened, and the code host's runner when one is given. */
export type CarryNoteOptions = { reason: string; gh?: RowsRun; };

/** A PR note that was left on the pull request. */
export type CommentedNote = { commented: true; prNumber: number; };

/** A PR note that was not left, with the reason. */
export type NotCommentedNote = { commented: false; reason: string; };

/** The outcome of leaving the PR note. */
export type CarryNoteResult = CommentedNote | NotCommentedNote;

/** The comment to leave on a pull request, naming who carried the branch. */
export type PullNote = { prNumber: number; branch: string; body: string; gh: RowsRun | undefined; };

/** The runner of a git call, when one is given. */
export type CommandRunDependencies = { run?: CommandRun; };

/** The options of the carry's entry point: the runners, the stamper, a work directory, the working directory, and the output sinks. */
export type CarryMainDependencies = { run?: CommandRun; stamp?: typeof stampWorktree; workDir?: string; cwd?: string; out?: TextSink; err?: TextSink; };

/** The options of carrying a branch: the runner, a work directory for tests, the stamper and the removal-log writer. */
export type CarryBranchDependencies = { run?: CommandRun; workDir?: string; stamp?: typeof stampWorktree; record?: typeof recordRemoval; };

/** The runner and the removal-log writer a scratch tree's removal is made with. */
export type ScratchRemovalDependencies = { run: CommandRun; record: typeof recordRemoval; };
