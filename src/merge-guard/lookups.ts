// @ts-check
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import { factOf } from "../lib/unreadable.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";
import { delegates, rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { type ApprovalFacts, approvalFactsOf } from "../ticket-port/approval-reads.ts";
import type { GhRunner, LookedUpCheckRun } from "./index.types.ts";
import type { ClosingIssue, LookupRead, RecentClosesPr } from "./lookups.types.ts";

/** What could not be read when the approval facts are unreadable. */
export const APPROVALS_UNREAD = "this PR's reviews and the commits since each approval (#5038)";

const reads = delegates("requiredContextsOf", "checkRunsOfCommit", "closingIssuesOf", "recentClosesPrsOf");

/**
 * Every importer reaches GitHub through this, so the leak guard sits here rather than at each call site.
 * The code host runs it through its transitional `ownRun`, for importers that hold no runner of their own; that goes when the last of them moves.
 * @param arguments_ the arguments of one `gh` call
 */
export const gh = (arguments_: string[]) => {
  assertNoLeakInArgv(rows().command, arguments_);
  return rows().ownRun(arguments_);
};

/**
 * The branch-protection required status-check contexts for `main`, or `null` if the lookup failed.
 *
 * The protection endpoints are repository-admin only and 404 for an agent credential, so this reads `branches/main`,
 * which answers with `pull` permission and carries the same list under `.protection.required_status_checks`.
 * A `protected` branch that shows no such list yields `null` rather than `[]`, because "could not read" is not "nothing is required".
 */
export function lookupRequiredContexts() {
  return lookup(() => reads.requiredContextsOf({ repo: REPO }));
}

/**
 * Each lookup returns null on failure rather than an empty answer -- the distinction every rule needs.
 * `[]` reads as "nobody holds this row"; `null` reads as "I could not ask".
 * @template T
 * @param function_ the read to attempt
 */
export function lookup<T>(function_: LookupRead<T>): T | null {
  try {
    return function_();
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The real, current tip of a branch on `origin` right now. Never GitHub's `headRefOid`, which can lag a push.
 * An unparseable or empty `ls-remote` line is `null` too, since neither means "the branch has no tip".
 * It runs git under `sandboxGitEnvironment()`, because a leaked `GIT_DIR` sends a spawned git call to the wrong repository, and `git-spawn-classification.test.ts` requires every git-spawning file to do the same.
 * @param branchName the branch whose tip is read
 */
export function lookupBranchTip(branchName: string): string | null {
  return lookup(() => {
    const line = execFileSync("git", ["ls-remote", "origin", branchName],
      { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
    const sha = line.split(/\s+/, 1)[0];
    return sha || null;
  });
}

/**
 * Every check run recorded against a commit sha, or `null` if the lookup failed.
 * Each run keeps its `id`, the ordering key `checkReasons` needs to take the newest run of a name. GitHub keeps every run for a head, so a superseded or cancelled attempt is in this list beside the one that decided.
 * @param sha the commit whose check runs are read
 */
export function lookupCheckRuns(sha: string): LookedUpCheckRun[] | null {
  return lookup(() => reads.checkRunsOfCommit({ repo: REPO, sha }));
}

/**
 * Which issues arming PR `number` would close, resolved by GitHub itself (never a `Closes #N` regex over
 * the PR body). `null` on failure, same as every other lookup here.
 * Each issue says which repository IT is in, because a PR of another repository closes a row by the full form.
 * The host gate asks through `run`, the caller's own `gh`, so it uses the identity and the census the caller already has.
 * @param number the pull request whose closing issues are read
 * @param repository the pull request's own repository, which defaults to `REPO`
 * @param run the caller's own `gh` runner; absent, the code host's own
 */
export function lookupClosingIssues(number: number, repository: string = REPO, run?: GhRunner): ClosingIssue[] | null {
  return lookup(() => reads.closingIssuesOf({ repo: repository, number, run }));
}

/**
 * What `approvalHeadReasons` needs for PR `number`, or an Unreadable if any read failed. The reads live in the port, which names no `gh`.
 * @param number the pull request whose approval facts are read
 * @param head the head the approval facts are read for
 */
export function lookupApprovalFacts(number: number, head: string): ApprovalFacts | Unreadable {
  return factOf(approvalFactsOf({ repo: REPO, number, head }), APPROVALS_UNREAD);
}

/**
 * The newest OPEN and MERGED PRs (drafts included), each with its body and the issue numbers GitHub resolved
 * as closing references -- ONE query, for `closes-mismatch-check`'s repo-wide diagnostic. MERGED is
 * read too because a merged PR keeps its `closingIssuesReferences`, and an open pre-outage PR that still
 * resolves would otherwise sit in every newer PR's window and veto the repo-wide pass for good.
 * `null` on failure, same as every other lookup here: unread data is never evidence of a repo-wide fault.
 * @param run the caller's own `gh` runner; absent, the code host's own
 */
export function lookupRecentClosesPrs(run?: GhRunner): RecentClosesPr[] | null {
  return lookup(() => reads.recentClosesPrsOf({ repo: REPO, run }));
}
