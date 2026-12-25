/** A pull request GitHub associates with a commit: its number and its head's sha. */
export type PullRequestHead = { number: number; headRefOid: string; };
/** One check run of a pull request's head, with its status and conclusion. */
export type CheckRunRead = { name: string; status: string; conclusion: string | null; completedAt: string | null; };
/** The inputs of the liveness verdict of one commit: the commit and the three lookups it was built from. */
export type CommitLivenessInput = {
  sha: string;
  pulls: PullRequestHead[] | null;
  required: string[] | null;
  runs: CheckRunRead[] | null;
};
/** The verdict on one commit: its exit code, the reasons it is not tested, and the pull request it came from. */
export type CommitVerdict = { code: number; reasons: string[]; pr: number | null; };
/** The inputs of the verdict when a read is missing: the commit, its pull request, and which reads are unknown. */
export type UnreadableChecks = { sha: string; pr: number; requiredUnread: boolean; runsUnread: boolean; };
