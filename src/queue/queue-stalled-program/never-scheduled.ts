/** A head GitHub never scheduled a run for: when it landed, and whether it is old enough to name. */
import type { AgeAgainstThreshold, HeadDateRunner, NeverScheduledInput, StallVerdict } from "../queue-stalled.types.ts";

/**
 * Five minutes is about double the longest scheduling delay measured on 25 recent pushes, and far below the 51 minutes a PR once sat with no run.
 */
export const DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS = 5 * 60 * 1000;

/**
 * PURE. #1810: is this PR one GitHub never scheduled a run for -- a check-runs population of zero, not a
 * check-runs population that has not settled yet?
 *
 * UNLIKE every other predicate in this file, this one does not require `armed` -- #1808 was never armed
 * (nothing arms a PR with no green gate), and the whole point is to name a PR before it gets anywhere
 * near arming. It looks at the open PR itself: is it a draft, how old is it, and does its head carry even
 * one check run of any kind.
 *
 * A DRAFT IS NEVER FLAGGED, REGARDLESS OF AGE. Not because CI skips drafts (`ci.yml`'s `pull_request`
 * trigger carries no draft filter, so one ordinarily still runs) but because a draft is a PR its own
 * author has not yet asked anyone -- human or workflow -- to look at; `plugins/github/merge-flow/merge-queue.ts`'s own
 * `pr.isDraft` short-circuit reads the same population the same way.
 *
 * `checkRunCount > 0` clears this predicate NO MATTER THE CONCLUSION -- a run that failed, is still
 * running, or even one that was cancelled is proof GitHub scheduled *something* for this commit, which is
 * the one fact this predicate exists to test for. Whether that run is healthy is every other predicate's
 * question, not this one's.
 * Every other watcher keys on something having happened, so an empty rollup would read as "not yet" forever.
 *
 * @param given the PR's draft flag, the age of its head commit and its check runs
 * @param given.isDraft whether the PR is a draft
 * @param given.ageMs how old the head commit is, in milliseconds
 * @param given.checkRunCount the check runs on the head
 * @param given.thresholdMs how old a head with no runs must be before it is named
 */
export function neverScheduledVerdict({
  isDraft, ageMs, checkRunCount, thresholdMs = DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS,
}: NeverScheduledInput): StallVerdict {
  if (isDraft) {
    return { stalled: false, code: "DRAFT", reason: "draft -- not yet asking for a run" };
  }
  if (checkRunCount > 0) return scheduledRunsVerdict(checkRunCount);
  if (ageMs < thresholdMs) return tooRecentVerdict({ ageMs, thresholdMs });
  return unscheduledVerdict(ageMs);
}

function scheduledRunsVerdict(checkRunCount: number): StallVerdict {
  return {
    stalled: false, code: "HAS_RUNS",
    reason: `${checkRunCount} check run(s) on this head -- GitHub scheduled something, whatever it concluded`,
  };
}

function tooRecentVerdict({ ageMs, thresholdMs }: AgeAgainstThreshold): StallVerdict {
  return {
    stalled: false, code: "TOO_RECENT",
    reason: `no check runs yet, but only ${Math.round(ageMs / 1000)}s old -- below the `
      + `${Math.round(thresholdMs / 60_000)}m floor for ordinary Actions scheduling latency`,
  };
}

function unscheduledVerdict(ageMs: number): StallVerdict {
  return {
    stalled: true, code: "NEVER_SCHEDULED",
    reason: `open, not draft, ${Math.round(ageMs / 60_000)}m old with zero check runs on its head -- `
      + "GitHub did not schedule anything for this commit",
  };
}

/**
 * When THIS COMMIT landed, read from git -- or `null` when git could not answer (the sha not fetched
 * locally, or `git log` failed some other way). The COMMITTER date (`%cI`), not GitHub's `pr.createdAt`.
 *
 * #1814: `examinePr` used to read `pr.createdAt` for `prAgeMs` -- when GitHub OPENED the pull request,
 * which never moves. A PR force-pushed to a fresh head keeps its old `createdAt` but lands with
 * `checkRunCount: 0` (GitHub zeroes `statusCheckRollup` on synchronize), so an old PR with a brand-new
 * head was flagged `NEVER_SCHEDULED` before GitHub had any chance to schedule a run for that head -- the
 * PR's age, not the head's. Reading `headRefOid`'s own committer date instead answers the question this
 * check actually asks: how long has GITHUB HAD THIS COMMIT, not how long has the pull request existed.
 *
 *
 * @param headSha the commit to date
 * @param runGit runs git and returns its status and stdout
 * @returns the commit's committer date, or null when git could not answer
 */
export function headCommittedAt(headSha: string, runGit: HeadDateRunner): string | null {
  const result = runGit(["log", "-1", "--format=%cI", headSha]);
  if (result.status !== 0) return null;
  const value = (result.stdout ?? "").trim();
  return value === "" ? null : value;
}
