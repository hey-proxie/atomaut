/**
 * The branches `origin` already holds for a row, and the refusal that names them.
 */

import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import { branchesForRow,LS_REMOTE_ARGS } from "../row-branch-rule.ts";
import type { RowBranchHead } from "../row-branch-rule.types.ts";

/**
 * The refusal for a row whose work may already be on `origin` under a branch nobody here named. It must be followable, and "claim it again with `--branch=<that branch>`" is not, since the check would refuse that too; so it names the real exits, including one for a trailing number that is a coincidence.
 * It names no owner and reads no claim record, because reading one would spend the GraphQL pool in the outage this guard exists for: a stale row means that pool is gone. `git log origin/<branch>` says whose work it is without spending anything.
 * @param issueNumber the row
 * @param found the row's branches on origin, with their heads
 */
export function rowBranchRefusal(issueNumber: number, found: RowBranchHead[]): string {
  const named = found.map(({ branch, head }) => `\`${branch}\` at ${head}`).join("; ");
  return `origin ALREADY HOLDS ${found.length === 1 ? "a branch" : `${found.length} branches`} for row #${issueNumber}: `
    + `${named}. Refusing before any write: this row's work may already be pushed, and the board cannot show it -- `
    + "opening the PR that would is the one act that spends GraphQL, so a row goes stale precisely when the pool is "
    + "gone (#2014). This refusal therefore reads no claim record and asks no API; what to do next, after reading the "
    + rowBranchNextSteps(issueNumber, found[0].branch);
}

function rowBranchNextSteps(issueNumber: number, branch: string): string {
  return `work with \`git fetch origin && git log origin/${branch}\` and `
    + `\`git diff origin/main...origin/${branch}\`: `
    + "if it is YOUR OWN earlier work, finish it on that branch and open its PR -- you do not need a fresh claim; "
    + "if it is another session's, leave this row alone, say on the row that the branch exists, and take another row; "
    + `if its trailing -${issueNumber} is a coincidence rather than this row's work, delete that branch on origin and `
    + "claim again.";
}

/**
 * Every branch `origin` holds whose name ends `-<issueNumber>`, whatever the claimer chose to call theirs. `ls-remote` spends no GraphQL, which is the point: the board goes stale exactly when the pool is exhausted and no pull request could be opened, so a detector that spent the pool would be blind in that same outage.
 * The gate reads the same listing under a different failure policy, deliberately, so this function keeps its own: a listing that fails throws, since "could not ask origin" is not "the row has no branch".
 * @param issueNumber the row
 * @param run the function that runs commands
 */
export function rowBranchesOnOrigin(issueNumber: number, run: typeof defaultRun): RowBranchHead[] {
  return branchesForRow(originListing(issueNumber, run), issueNumber);
}

function originListing(issueNumber: number, run: typeof defaultRun): string {
  try {
    return run("git", [...LS_REMOTE_ARGS]);
  } catch (error) {
    throw new Error(`row-claim: could not ask origin which branches it holds for row #${issueNumber} -- refusing to `
      + `claim on a guess. ${(error as Error).message}`, { cause: error });
  }
}
