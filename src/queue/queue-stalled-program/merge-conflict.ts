/** An armed, green pull request that cannot merge because its content conflicts with `origin/main`. */
import { normaliseConclusion,SUCCESS } from "../../ci/newest-check-run.ts";
import type { GitRunner } from "../index.types.ts";
import type { AgeAgainstThreshold, MergeTreeConflict, StalledInput,StallVerdict } from "../queue-stalled.types.ts";

/**
 * A conflict is named only after the PR has been armed this long, since a conflict computed against a stale local view of origin/main is a false alarm.
 */
export const DEFAULT_STALL_THRESHOLD_MS = 30 * 60 * 1000;

/**
 * Runs the real `git merge-tree`, never re-implements its logic. GitHub's `mergeable` is computed lazily and can read UNKNOWN, so the conflict is asked of git directly.
 * The file list is read from the first paragraph of stdout, since the trailer's wording is not a contract git makes.
 *
 * @param base the base ref, `origin/main`
 * @param headSha the PR's head commit
 * @param runGit runs git and returns its status and stdout; a test supplies captured output
 * @returns whether the merge conflicts, and the conflicting paths
 */
export function mergeTreeConflict(base: string, headSha: string, runGit: GitRunner): MergeTreeConflict {
  const { status, stdout } = runGit(["merge-tree", "--write-tree", "--name-only", base, headSha]);
  if (status === 0) return { conflict: false, files: [] };
  const [fileSection = ""] = stdout.split("\n\n", 1);
  const files = fileSection.split("\n").slice(1).filter(Boolean);
  return { conflict: true, files };
}

/**
 * PURE. Does this PR need reporting, and why? It only speaks. A PR whose gate has not concluded SUCCESS is waiting, never stalled, so a waiting PR and one that can never merge never print alike.
 *
 * @param given the PR's state
 * @param given.armed whether the PR is armed for auto-merge
 * @param given.gateConclusion the gate's conclusion as read, or null when it has none
 * @param given.conflict whether git finds a content conflict against origin/main
 * @param given.ageMs how long the PR has been armed, in milliseconds
 * @param given.thresholdMs how long a conflict is watched before it is named
 * @returns whether the PR is stalled, with its code and reason
 */
export function stalledVerdict({ armed, gateConclusion: rawConclusion, conflict, ageMs,
  thresholdMs = DEFAULT_STALL_THRESHOLD_MS }: StalledInput): StallVerdict {
  if (!armed) return { stalled: false, code: "NOT_ARMED", reason: "not armed for auto-merge -- not this check's concern" };
  const gateConclusion = normaliseConclusion(rawConclusion ?? "");
  if (gateConclusion !== SUCCESS) return waitingVerdict(gateConclusion);
  if (!conflict) return { stalled: false, code: "HEALTHY", reason: "armed, green, no conflict -- waiting its turn" };
  return conflictVerdict({ ageMs, thresholdMs });
}

function waitingVerdict(gateConclusion: string | null): StallVerdict {
  return {
    stalled: false, code: "WAITING",
    reason: `gate has not concluded SUCCESS (${gateConclusion === null ? "no conclusion yet" : gateConclusion}) -- healthy, still `
      + "running or not yet checked",
  };
}

function conflictVerdict({ ageMs, thresholdMs }: AgeAgainstThreshold): StallVerdict {
  if (ageMs < thresholdMs) return {
    stalled: false, code: "TOO_RECENT",
    reason: `conflict detected but only armed ${Math.round(ageMs / 60_000)}m ago -- below the `
      + `${Math.round(thresholdMs / 60_000)}m floor against a stale local view of origin/main`,
  };
  return {
    stalled: true, code: "CONFLICTING",
    reason: "armed and green, but cannot ever merge as-is -- content conflicts against origin/main",
  };
}
