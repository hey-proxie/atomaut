import type { EqualPatchApproval } from "../../../src/plugins/contracts/equal-patch.types.ts";
import type { AsyncGh } from "../index.types.ts";

/** The patch id of a diff, or null when it has none (an empty diff) or could not be worked out. */
export type PatchIdOf = (diff: string) => Promise<string | null>;

/** One review as the door reads it. */
export type ReadReview = Readonly<{ state: string; login: string; body: string; commit: string; url: string; at: number }>;

/** One review as `gh` prints it, before its commit and its time are read: the login, body, commit, url and submitted time as text. */
export type RawReview = { state: string; login: string; body: string; commit: string; url: string; at: string };

/** What `readEqualPatchApproval` is asked besides the pull request's address and head: the reviewer's account, the runner and the patch reader. */
export type EqualPatchReads = { reviewer: string; run: AsyncGh; patchIdOf: PatchIdOf };

/** What `readEqualPatchApproval` asks: the pull request `number` of `repository`, its `head` commit and the `reviewer` account. */
export type Ask = { repository: string; number: number; head: string; reviewer: string };

/** What the verdicts say: the approval, "none", or null for "could not ask". */
export type Outcome = EqualPatchApproval | "none" | null;

/** The head's patch id and the way to read the patch id of any commit of the pull request. */
export type PatchRead = { headId: string; idAt: (commit: string) => Promise<string | null> };

/** A `git` run with a diff on its standard input: its exit status and what it printed. */
export type GitRun = (input: string) => Promise<{ status: number | null; stdout: string }>;

/** One review a stub `gh` answers with: its state, and the login, body, commit and time it carries (each defaulted by the stub). */
export type StubReview = { state: string; login?: string; body?: string; commit?: string; at: string; url?: string };

/** The switches of a stub `gh`: whether reading the reviews is refused. */
export type StubOptions = { failReviews?: boolean };

/** The commit a verdict was read at, as the approval names it. */
export type ReviewedCommit = { commit: string };
