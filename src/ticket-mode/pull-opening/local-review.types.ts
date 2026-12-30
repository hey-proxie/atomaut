import type { GitAsync } from "./index.types.ts";
import type { LocalVerdict } from "./local-review-record.types.ts";

/** What `runLocalReview` needs, each a seam a test replaces. */
export type LocalReviewDependencies = Readonly<{
  /** `git` in the worktree the command runs in. Asynchronous: no synchronous spawn is allowed in ticket mode. */
  git: GitAsync;
  /** Ask the reviewer, working in `cwd`, and return its last message (`codexReview`). Its sandbox is read-only with no network. */
  review: (options: { cwd: string; prompt: string; model: string; effort: string }) => Promise<string>;
  /** Read the verdict line of the reviewer's reply (`review/review-eval/reply-verdict.ts`'s `verdictOf`). */
  verdictOf: (reply: string) => LocalVerdict | null;
  /** The reviewer's model and effort, as the eval runs it. */
  model: string;
  effort: string;
  /** The `row-review` skill's `SKILL.md`, as the repository ships it. */
  skill: string;
  /** The run's folder beside its outcome file, where the brief is and the record goes. */
  ticketDir: string;
  /** The branch `--base` names, or null for the repository's default one. */
  baseBranch: string | null;
  now: () => number;
}>;

/** What the command says, and how it exits: 0 convinced, 1 not convinced, 2 no verdict or nothing reviewed. */
export type LocalReviewResult = Readonly<{ code: 0 | 1 | 2; out: string }>;

/** A review's stamp: the commit it reviewed, the branch the diff was read against, and when the review was made. */
export type LocalReviewStamp = { head: string; base: string; at: string };

/** The folder beside the outcome file where a review's diff and reply go, with the diff's file. */
export type WrittenDiff = { dir: string; diffFile: string };

/** A review's diff as written, or the refusal that says why nothing was reviewed. */
export type DiffOutcome = WrittenDiff | { refused: LocalReviewResult };

/** What the review's diff is read for: the worktree, the branch it is read against, and the review's stamp. */
export type DiffInputs = { tree: string; base: string; record: LocalReviewStamp };

/** What a review with no verdict is recorded with: the worktree, the review's stamp, and why there is no verdict. */
export type NoVerdictInputs = { tree: string; record: LocalReviewStamp; problem: string };

/** The reviewer's reply, or why it could not run. */
export type ReviewerAnswer = { text: string } | { problem: string };

/** What the reviewer is asked: the worktree it works in and its prompt. */
export type ReviewerAsk = { cwd: string; prompt: string };

/** What a reviewer's reply is recorded with: the worktree, its folder beside the outcome file, the review's stamp and the reply. */
export type ReplyInputs = { tree: string; dir: string; record: LocalReviewStamp; reply: string };

/** The inputs of the reviewer's prompt: the review method, the brief, the diff file, the branch it is read against, and the commit. */
export type ReviewPromptInputs = { skill: string; brief: string; diff: string; base: string; head: string };

/** One call of the reviewer a test records: the worktree it worked in, its prompt, and its model and effort. */
export type ReviewCall = { cwd: string; prompt: string; model: string; effort: string };

/** The fake worktree's answers that a test may change: its head, uncommitted status, diff, and the error a fetch fails with. */
export type FakeGitOptions = { head?: string; status?: string; diff?: string; fetch?: Error };

/** A run started by the pool: what its brief says, and whether it is marked for the local review. */
export type RunStart = { brief: string; marked: boolean };
