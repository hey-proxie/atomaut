import type { Git } from "../worktree-ready/index.types.ts";

/** Why the board pushed nothing more: the pull request is `queued` for merging, or has `merged`. */
export type PullSettled = "queued" | "merged";

/** What came of the board's own pushes: all of them worked, the error of the last failure in git's words with the checkout it was in (`repo`, which the hold on a repository is keyed by, HEY-109), or `unchecked` when no checkout of the run is on the ticket's branch, so there is nothing of the worker's to push. */
export type PushCheck = Readonly<{ ok: true; repos: readonly string[] } | { ok: false; error: string; repo: string } | { unchecked: true }>;

/** A ticket's key and the branch its work is pushed to. */
export type TicketBranch = Readonly<{ key: string; branch: string }>;

/** The name of the branch a checkout is on. */
export type BranchName = { branch: string };

/** The error git gave when a checkout's branch could not be read. */
export type BranchError = { error: string };

/** The checkouts of a run to push from, with the branch they are pushed to. */
export type PushEachRequest = { git: Git; folder: string; repos: readonly string[]; branch: string };

/** The parts of a failed git call that carry its words: its stderr and its message. */
export type GitErrorParts = { stderr?: unknown; message?: unknown };

/** A git's answer to the nth push, from 1: undefined takes the push, a string refuses it with those words. */
export type PushScript = (attempt: number) => string | undefined;

/** One call the fake git was asked: where it ran and its arguments. */
export type GitCall = { cwd: string; args: string[] };

/** The branch a fake checkout is on, and the error its branch cannot be read with. */
export type FakeHead = { branch: string; broken?: string };

/** How a hand-back test sets up its run: the pushes, the outcome the worker writes, its checkout, branch and prompts. */
export type HandBackOptions = { push?: PushScript; outcome?: Record<string, unknown>; checkout?: boolean; branch?: string; broken?: string; promptAsync?: (arguments_: string[]) => Promise<string> };
