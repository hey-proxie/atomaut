/** THE LIFETIME RULE: which open pull requests are past it, why each other one is kept, and what a closed one is told. PURE. */
import type { SweptPull } from "../../plugins/contracts/code-host-rows-pullwork.types.ts";
import { BLOCKED_LABEL } from "../../project/project-vocabulary.ts";
import type { AgeLimit, ClosingPR, KeepReasonInput, PRDecision, PullRequestDecisionInput } from "../stranded-branches.types.ts";

/**
 * A PR as the decision wants it. `checksGreen` is true for BEHIND and CLEAN only: BLOCKED and DIRTY are the PR's own problem, and the train will not touch them.
 * @param pr the open PR as the code host reports it
 * @param now the moment the age is measured from
 */
export function prForDecision(pr: SweptPull, now: Date) {
  return {
    number: pr.number,
    headRefName: pr.headRefName,
    ageHours: (now.getTime() - new Date(pr.createdAt).getTime()) / 3_600_000,
    isDraft: Boolean(pr.isDraft),
    labels: (pr.labels ?? []).map((label) => String(label.name)),
    checksGreen: pr.mergeStateStatus === "BEHIND" || pr.mergeStateStatus === "CLEAN",
    behind: pr.mergeStateStatus === "BEHIND" ? 1 : 0,
  };
}

/**
 * The comment a closed PR gets. The branch is kept and the comment says so, because a sweep that also deleted it would destroy work that may be sound. A PR left open this long costs more to resolve than to rebuild.
 * @param pr the PR being closed
 * @param pr.number the PR's number
 * @param pr.headRefName the branch the PR was opened from, which the closure keeps
 * @param why the reason the sweep gave for closing
 */
export function staleClosureComment(pr: ClosingPR, why: string) {
  return `Closed as STALE by the lifetime sweep, not rejected — ${why}.\n\n`
    + `**The branch \`${pr.headRefName}\` is kept.** Nothing is lost: rebuild from today's \`main\` and open `
    + "a fresh PR. That is what happened to #172, whose branch was kept and whose content was re-derived "
    + "from it in an hour once the decision was made.\n\n"
    + "This is not a judgement on the work. A PR open this long is behind far enough that resolving it "
    + "costs more than rebuilding it, and every merge in this repository's record has happened well "
    + "inside the window.";
}

/**
 * Four hours sits above the 90th percentile time to merge (2.5 hours) and far below anything that has failed to merge. PRs no longer drift unattended, so an old PR is one that is abandoned rather than merely stale. A PR labelled `blocked` was refused by a person, and a clock does not overrule that. A green PR that is merely behind is the merge train's, waiting its turn, and closing it would punish it for the queue's latency. The age is shown in hours and minutes, since one decimal would render 3.98h and 4.02h alike and misstate a kept PR on the boundary.
 * @param pr the open PR, with the age and merge state the decision reads
 * @param pr.number the PR's number
 * @param pr.ageHours how long the PR has been open, in hours
 * @param pr.isDraft true when the PR is a draft
 * @param pr.labels the PR's label names
 * @param pr.checksGreen true when the merge state is BEHIND or CLEAN
 * @param pr.behind 1 when the PR is behind main, otherwise 0
 * @param options the sweep's options
 * @param options.maxAgeHours the age in hours past which a PR is closed
 */
export function decideForPR(pr: PullRequestDecisionInput, { maxAgeHours }: AgeLimit): PRDecision {
  const age = `${Math.floor(pr.ageHours)}h${String(Math.round((pr.ageHours % 1) * 60)).padStart(2, "0")}m`;
  if (pr.ageHours < maxAgeHours) return { action: "keep", why: `${age} old, under the ${maxAgeHours}h line` };
  const kept = keepReasonOf(pr);
  if (kept !== undefined) return { action: "keep", why: kept };
  return { action: "close",
    why: `${age} old, past the ${maxAgeHours}h line, and not waiting on anything` };
}

function keepReasonOf(pr: KeepReasonInput): string | undefined {
  if (pr.isDraft) return "a draft is not offered for merge, so its age says nothing";
  if ((pr.labels ?? []).includes(BLOCKED_LABEL)) return `labelled \`${BLOCKED_LABEL}\` -- a person refused this, and a clock does not overrule it`;
  if (pr.checksGreen === true && (pr.behind ?? 0) > 0) {
    return "green and behind, so it is the merge train's and is waiting its turn -- closing it would "
      + "punish a PR for the queue's latency rather than for its own staleness";
  }
  return undefined;
}
