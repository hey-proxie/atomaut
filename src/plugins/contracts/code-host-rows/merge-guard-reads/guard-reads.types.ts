/** Types of guard-reads. */

import type { At, BranchPull, ClosingIssue, GuardCheckRun, GuardPullRead, OutcomeRead, RecentClosesPull } from "../record-shapes.types.ts";

/** What the merge guard reads: branch protection, check runs, `main`'s tip, the rows a pull request closes and the pull request itself. */
export interface RowsGuardReads {
  requiredContextsOf(request: At<{ repo: string }>): string[] | null;
  checkRunsOfCommit(request: At<{ repo: string; sha: string }>): GuardCheckRun[];
  mainTipDateOf(request: At<{ repo: string }>): string | null;
  behindByOf(request: At<{ repo: string; head: string }>): number | null;
  closingIssuesOf(request: At<{ repo: string; number: number }>): ClosingIssue[];
  recentClosesPrsOf(request: At<{ repo: string }>): RecentClosesPull[];
  pullForGuard(request: At<{ repo: string; number: number }>): GuardPullRead;
  pullForCiGate(request: At<{ repo: string; number: number }>): GuardPullRead;
  pullOutcomeOf(request: At<{ repo: string; number: number }>): OutcomeRead;
  openPullsOfBranch(request: At<{ repo: string; branch: string }>): BranchPull[];
}
