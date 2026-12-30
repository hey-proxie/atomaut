/** ONE open pull request asked all three questions. It only reads. */
import { execFileSync } from "node:child_process";

import { newestConclusion, normaliseConclusion,SUCCESS } from "../../ci/newest-check-run.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GitRunner } from "../index.types.ts";
import type { ArmedPr, ArmedPrCheckInput, ConflictFinding, ExamineResult, FailedGitCall, PrCheckInput, PrFinding, QueuedPr } from "../queue-stalled.types.ts";
import { mergeTreeConflict, stalledVerdict } from "./merge-conflict.ts";
import { headCommittedAt, neverScheduledVerdict } from "./never-scheduled.ts";
import { supersedingGateVerdict } from "./superseded-gate.ts";

/**
 * Examines one PR for a conflict on an armed, green PR, a superseded gate, or a head GitHub never scheduled a run for.
 * It only reports: updating a branch under an author who is mid-rebase can revert their work, so nothing here rebases, updates or closes.
 * The never-scheduled check is not gated on armed or green, since a PR that was never armed is the one it exists to name.
 * The superseded verdict reads every run, since the older run that succeeded is what it compares with.
 * The check-run count is the raw population: any run, even a superseded one, proves GitHub scheduled something at this head.
 * An unreadable head falls back to age 0, so a read failure can never manufacture a NEVER_SCHEDULED.
 *
 * @param pr the QueuedPr
 * @param now the current time, in milliseconds since the epoch
 * @param runGit reads git's answer; a test supplies a fake, and the default is the real git binary
 */
export function examinePr(pr: QueuedPr, now: number, runGit: GitRunner = runGitForReal): ExamineResult {
  const isArmed = Boolean(pr.autoMergeRequest);
  const superseded = supersededOf({ pr, armed: isArmed });
  const neverScheduled = neverScheduledOf({ pr, now, runGit });
  if (!isGreen({ pr, armed: isArmed })) return { superseded, neverScheduled, examined: false };
  const conflicting = conflictingOf({ pr, armed: isArmed, now, runGit });
  return { conflicting, neverScheduled, examined: true };
}

function supersededOf({ pr, armed }: ArmedPr): PrFinding | undefined {
  const blocking = supersedingGateVerdict({ armed, runs: pr.statusCheckRollup });
  return blocking.code === "SUPERSEDED" ? { number: pr.number, reason: blocking.reason } : undefined;
}

function isGreen({ pr, armed }: ArmedPr): boolean {
  return armed && normaliseConclusion(newestConclusion(pr.statusCheckRollup, "gate") ?? "") === SUCCESS;
}

function neverScheduledOf({ pr, now, runGit }: PrCheckInput): PrFinding | undefined {
  const headCommitAt = headCommittedAt(pr.headRefOid, runGit);
  const prAgeMs = headCommitAt ? now - Date.parse(headCommitAt) : 0;
  const checkRunCount = (pr.statusCheckRollup ?? []).length;
  const scheduleVerdict = neverScheduledVerdict({ isDraft: Boolean(pr.isDraft), ageMs: prAgeMs, checkRunCount });
  return scheduleVerdict.stalled ? { number: pr.number, reason: scheduleVerdict.reason } : undefined;
}

function conflictingOf({ pr, armed, now, runGit }: ArmedPrCheckInput): ConflictFinding | undefined {
  const ageMs = armed && pr.autoMergeRequest ? now - Date.parse(pr.autoMergeRequest.enabledAt) : 0;
  const { conflict, files } = mergeTreeConflict("origin/main", pr.headRefOid, runGit);
  const verdict = stalledVerdict({ armed, gateConclusion: newestConclusion(pr.statusCheckRollup, "gate"), conflict, ageMs });
  return verdict.stalled ? { number: pr.number, reason: verdict.reason, files } : undefined;
}

function runGitForReal(commandArguments: string[]) {
  try {
    const stdout = execFileSync("git", commandArguments,
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: sandboxGitEnvironment() });
    return { status: 0, stdout };
  } catch (error) {
    const failure = (error as FailedGitCall);
    return { status: failure.status ?? 1, stdout: failure.stdout ?? "" };
  }
}
