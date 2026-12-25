#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: name the armed, green PRs that can never merge because they are behind and conflicting
/**
 * The entry guard compares realpaths, since a bare file:// comparison misreads a path with a space in it or a symlinked checkout.
 */
import { execFileSync } from "node:child_process";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { outsideArmOn } from "../pulls/arm-pr.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { newestConclusion, newestRun, normaliseConclusion, SUCCESS, workflowRunIdOf } from "../ci/newest-check-run.ts";
/**
 * A lookup that failed exits CANNOT_ASK, which is inconclusive and never read as fine.
 */
export const EXIT = { EXAMINED: 0, CANNOT_ASK: 2 };

/**
 * A conflict is named only after the PR has been armed this long, since a conflict computed against a stale local view of origin/main is a false alarm.
 */
export const DEFAULT_STALL_THRESHOLD_MS = 30 * 60 * 1000;

/**
 * Five minutes is about double the longest scheduling delay measured on 25 recent pushes, and far below the 51 minutes a PR once sat with no run.
 */
export const DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS = 5 * 60 * 1000;

/**
 * PURE-ish (injectable git). Exactly how many commits on `base` are not yet on `headSha` -- the real
 * count `gh pr list` does not expose, computed locally the same way `mergeTreeConflict` computes
 * conflicts rather than trusting GitHub's lazily-computed `mergeable`/`mergeStateStatus`.
 *
 *
 * @param base the base ref
 * @param headSha the PR's head commit
 * @param runGit runs git and returns its status and stdout
 */
export function behindByCount(base: string, headSha: string, runGit: (commandArguments: string[]) => { status: number; stdout: string; }): number {
  const { status, stdout } = runGit(["rev-list", "--count", `${headSha}..${base}`]);
  if (status !== 0) return 0;
  const commitsBehind = Number.parseInt(stdout.trim(), 10);
  return Number.isFinite(commitsBehind) ? commitsBehind : 0;
}

/**
 * The code host's own runner: `gh` as this process's account, with its stderr let through and its answer trimmed.
 *
 * @param commandArguments the arguments to `gh`
 */
const gh: RowsRun = (commandArguments) => rows().runnerWith({})(commandArguments).trim();

export type CheckRun = { name?: string, conclusion?: string | null, completedAt?: string | null, startedAt?: string | null, detailsUrl?: string | null };
export type QueuedPr = { number: number, headRefOid: string, autoMergeRequest?: { enabledAt: string } | null, statusCheckRollup?: CheckRun[], isDraft?: boolean };

/**
 * The report reads and reports: the flag only decides whether the copy run from outside the project exists, which is made only when the project's `decisions.json` switches `outside.arm` on.
 */
function main() {
  refuseUnknownFlags(["--outside-switches="], { entry: import.meta.url, command: "node packages/agent-org/src/queue/queue-stalled.ts" });
  exitUnlessOutsideArmed(flagValue(process.argv, "outside-switches"));
  const repository = repositoryFromEnvironmentOrExit();
  const prs = listOpenPullsOrExit(repository);
  fetchBranchTipsOrExit();
  const now = Date.now();
  const sinks = { stalled: [], superseded: [], neverScheduled: [] };
  for (const pr of prs) reportExaminedPr(examinePr(pr, now), sinks);
  printSummary(sinks);
  process.exit(EXIT.EXAMINED);
}

function exitUnlessOutsideArmed(switchesPath: string | undefined) {
  if (switchesPath === undefined || outsideArmOn(switchesPath)) {
    return;
  }

  console.log(`QUEUE: outside.arm is off (${switchesPath}), so the outside home examines nothing. The project's own report is unaffected.`);
  process.exit(EXIT.EXAMINED);
}

function repositoryFromEnvironmentOrExit(): string {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) {
    console.error("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to examine.");
    process.exit(EXIT.CANNOT_ASK);
  }
  return repository;
}

function listOpenPullsOrExit(repository: string) {
  try {
    return rows().openMainPullRollupsOf({ repo: repository, run: gh });
  } catch (error) {
    console.error(`CANNOT ASK: listing open PRs failed -- ${Error.isError(error) ? error.message : error}`);
    process.exit(EXIT.CANNOT_ASK);
  }
}

function fetchBranchTipsOrExit() {
  try {
    execFileSync("git", ["fetch", "origin", "--quiet", "+refs/heads/*:refs/remotes/origin/*"],
      { stdio: "pipe", env: sandboxGitEnvironment() });
  } catch (error) {
    console.error(`CANNOT ASK: fetching branch tips failed -- ${Error.isError(error) ? error.message : error}`);
    process.exit(EXIT.CANNOT_ASK);
  }
}

function printSummary(sinks: { stalled: number[]; superseded: number[]; neverScheduled: number[]; }) {
  if (sinks.stalled.length === 0) {
    console.log("QUEUE: nothing stalled -- every armed, green PR merges cleanly against origin/main.");
  } else {
    console.log(`QUEUE: ${sinks.stalled.length} stalled: ${sinks.stalled.join(" ")}`);
  }
  console.log(supersededLine(sinks.superseded));
  console.log(neverScheduledLine(sinks.neverScheduled));
}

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
export function examinePr(pr: QueuedPr, now: number, runGit: (commandArguments: string[]) => { status: number; stdout: string; } = runGitForReal): {
    conflicting?: { number: number; reason: string; files: string[]; };
    superseded?: { number: number; reason: string; };
    neverScheduled?: { number: number; reason: string; }; examined: boolean;
} {
  const isArmed = pr.autoMergeRequest !== null && pr.autoMergeRequest !== undefined;
  const superseded = supersededOf({ pr, armed: isArmed });
  const neverScheduled = neverScheduledOf({ pr, now, runGit });
  if (!isGreen({ pr, armed: isArmed })) return { superseded, neverScheduled, examined: false };
  const conflicting = conflictingOf({ pr, armed: isArmed, now, runGit });
  return { conflicting, neverScheduled, examined: true };
}

function supersededOf({ pr, armed }: { pr: QueuedPr; armed: boolean; }) {
  const blocking = supersedingGateVerdict({ armed, runs: pr.statusCheckRollup });
  return blocking.code === "SUPERSEDED" ? { number: pr.number, reason: blocking.reason } : undefined;
}

function isGreen({ pr, armed }: { pr: QueuedPr; armed: boolean; }): boolean {
  return armed && normaliseConclusion(newestConclusion(pr.statusCheckRollup, "gate")) === SUCCESS;
}

function neverScheduledOf({ pr, now, runGit }: { pr: QueuedPr; now: number; runGit: (commandArguments: string[]) => { status: number; stdout: string; }; }) {
  const headCommitAt = headCommittedAt(pr.headRefOid, runGit);
  const prAgeMs = headCommitAt ? now - Date.parse(headCommitAt) : 0;
  const checkRunCount = (pr.statusCheckRollup ?? []).length;
  const scheduleVerdict = neverScheduledVerdict({ isDraft: Boolean(pr.isDraft), ageMs: prAgeMs, checkRunCount });
  return scheduleVerdict.stalled ? { number: pr.number, reason: scheduleVerdict.reason } : undefined;
}

function conflictingOf({ pr, armed, now, runGit }: { pr: QueuedPr; armed: boolean; now: number; runGit: (commandArguments: string[]) => { status: number; stdout: string; }; }) {
  const ageMs = armed && pr.autoMergeRequest ? now - Date.parse(pr.autoMergeRequest.enabledAt) : 0;
  const { conflict, files } = mergeTreeConflict("origin/main", pr.headRefOid, runGit);
  const verdict = stalledVerdict({ armed, gateConclusion: newestConclusion(pr.statusCheckRollup, "gate"), conflict, ageMs });
  return verdict.stalled ? { number: pr.number, reason: verdict.reason, files } : undefined;
}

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
}: { isDraft: boolean; ageMs: number; checkRunCount: number; thresholdMs?: number; }): { stalled: boolean; code: string; reason: string; } {
  if (isDraft) {
    return { stalled: false, code: "DRAFT", reason: "draft -- not yet asking for a run" };
  }
  if (checkRunCount > 0) return hasRunsVerdict(checkRunCount);
  if (ageMs < thresholdMs) return tooRecentVerdict({ ageMs, thresholdMs });
  return unscheduledVerdict(ageMs);
}

function hasRunsVerdict(checkRunCount: number): { stalled: boolean; code: string; reason: string; } {
  return {
    stalled: false, code: "HAS_RUNS",
    reason: `${checkRunCount} check run(s) on this head -- GitHub scheduled something, whatever it concluded`,
  };
}

function tooRecentVerdict({ ageMs, thresholdMs }: { ageMs: number; thresholdMs: number; }): { stalled: boolean; code: string; reason: string; } {
  return {
    stalled: false, code: "TOO_RECENT",
    reason: `no check runs yet, but only ${Math.round(ageMs / 1000)}s old -- below the `
      + `${Math.round(thresholdMs / 60000)}m floor for ordinary Actions scheduling latency`,
  };
}

function unscheduledVerdict(ageMs: number): { stalled: boolean; code: string; reason: string; } {
  return {
    stalled: true, code: "NEVER_SCHEDULED",
    reason: `open, not draft, ${Math.round(ageMs / 60000)}m old with zero check runs on its head -- `
      + "GitHub did not schedule anything for this commit",
  };
}

/**
 * An armed PR is held by a superseding gate that did not succeed, while an older run's gate at its head did. It names both runs and the one action that clears it, and never acts.
 * Only distinct workflow run ids can order two gates: without them "newest" is a completion-time guess, so such a pair is not reported.
 * A still-running newest gate is not this, since it may yet succeed, and a red gate with no success on the head is an ordinary red.
 *
 * @param given the PR's armed flag and its check runs
 * @param given.armed whether the PR is armed for auto-merge
 * @param given.runs the check runs on the PR's head, or null for none
 * @returns the verdict's code and the reason for it
 */
export function supersedingGateVerdict({ armed, runs }: { armed: boolean; runs: CheckRun[] | null | undefined; }): { code: "NOT_ARMED" | "NO_GATE" | "RUNNING" | "GREEN" | "RED" | "UNORDERED" | "SUPERSEDED"; reason: string; } {
  if (!armed) return { code: "NOT_ARMED", reason: "not armed -- not this check's concern" };
  const newest = newestRun(runs, "gate");
  if (!newest) return { code: "NO_GATE", reason: "no gate run on this head" };
  const conclusion = normaliseConclusion(newest.conclusion);
  if (conclusion === null) return { code: "RUNNING", reason: "the newest gate has not concluded -- it may yet succeed" };
  if (conclusion === SUCCESS) return { code: "GREEN", reason: "the newest gate succeeded" };
  return failedGateVerdict({ runs, newest, conclusion });
}

function failedGateVerdict({ runs, newest, conclusion }: { runs: CheckRun[] | null | undefined; newest: CheckRun; conclusion: string; }): { code: "RED" | "UNORDERED" | "SUPERSEDED"; reason: string; } {
  const succeeded = (runs ?? []).find((run) => run !== newest && run?.name === "gate"
    && normaliseConclusion(run.conclusion) === SUCCESS);
  if (!succeeded) {
    return { code: "RED", reason: `the newest gate concluded ${conclusion} and no gate on this head succeeded -- an `
      + "ordinary red, not a superseded one" };
  }
  return supersessionVerdict({ newest, succeeded, conclusion });
}

function supersessionVerdict({ newest, succeeded, conclusion }: { newest: CheckRun; succeeded: CheckRun; conclusion: string; }): { code: "UNORDERED" | "SUPERSEDED"; reason: string; } {
  const [newestId, succeededId] = [workflowRunIdOf(newest), workflowRunIdOf(succeeded)];
  if (newestId === null || succeededId === null || newestId <= succeededId) {
    return { code: "UNORDERED", reason: `the newest gate by time concluded ${conclusion} after a gate on this head `
      + "succeeded, but the two do not carry distinct workflow run ids, so which attempt GitHub counts cannot be read "
      + "-- not reported" };
  }
  return { code: "SUPERSEDED", reason: `blocked by a superseding ${conclusion} gate: workflow run ${newestId}'s gate `
    + `${conclusion} after run ${succeededId}'s gate succeeded at this head -- re-run workflow run ${newestId} to clear it` };
}

function runGitForReal(commandArguments: string[]) {
  try {
    const stdout = execFileSync("git", commandArguments,
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: sandboxGitEnvironment() });
    return { status: 0, stdout };
  } catch (error) {
    const failure = (error as { status?: number, stdout?: string });
    return { status: failure.status ?? 1, stdout: failure.stdout ?? "" };
  }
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
export function headCommittedAt(headSha: string, runGit: (commandArguments: string[]) => { status: number; stdout?: string; }): string | null {
  const result = runGit(["log", "-1", "--format=%cI", headSha]);
  if (result.status !== 0) return null;
  const value = (result.stdout ?? "").trim();
  return value === "" ? null : value;
}

/**
 * Runs the real `git merge-tree`, never re-implements its logic. GitHub's `mergeable` is computed lazily and can read UNKNOWN, so the conflict is asked of git directly.
 * The file list is read from the first paragraph of stdout, since the trailer's wording is not a contract git makes.
 *
 * @param base the base ref, `origin/main`
 * @param headSha the PR's head commit
 * @param runGit runs git and returns its status and stdout; a test supplies captured output
 * @returns whether the merge conflicts, and the conflicting paths
 */
export function mergeTreeConflict(base: string, headSha: string, runGit: (commandArguments: string[]) => { status: number; stdout: string; }): { conflict: boolean; files: string[]; } {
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
  thresholdMs = DEFAULT_STALL_THRESHOLD_MS }: {
        armed: boolean; gateConclusion: string | null; conflict: boolean; ageMs: number;
        thresholdMs?: number;
    }): { stalled: boolean; code: string; reason: string; } {
  const gateConclusion = normaliseConclusion(rawConclusion);
  if (!armed) return { stalled: false, code: "NOT_ARMED", reason: "not armed for auto-merge -- not this check's concern" };
  if (gateConclusion !== SUCCESS) return waitingVerdict(gateConclusion);
  if (!conflict) return { stalled: false, code: "HEALTHY", reason: "armed, green, no conflict -- waiting its turn" };
  return conflictVerdict({ ageMs, thresholdMs });
}

function waitingVerdict(gateConclusion: string | null): { stalled: boolean; code: string; reason: string; } {
  return {
    stalled: false, code: "WAITING",
    reason: `gate has not concluded SUCCESS (${gateConclusion ?? "no conclusion yet"}) -- healthy, still `
      + "running or not yet checked",
  };
}

function conflictVerdict({ ageMs, thresholdMs }: { ageMs: number; thresholdMs: number; }): { stalled: boolean; code: string; reason: string; } {
  if (ageMs < thresholdMs) return {
    stalled: false, code: "TOO_RECENT",
    reason: `conflict detected but only armed ${Math.round(ageMs / 60000)}m ago -- below the `
      + `${Math.round(thresholdMs / 60000)}m floor against a stale local view of origin/main`,
  };
  return {
    stalled: true, code: "CONFLICTING",
    reason: "armed and green, but cannot ever merge as-is -- content conflicts against origin/main",
  };
}

/**
 * Prints one PR's lines and records it in the sinks. It is kept out of `main` so `main` stays under the repo's complexity ceiling.
 *
 * @param result what examinePr found for the PR
 * @param sinks the PR numbers each kind of finding was recorded under
 * @param sinks.stalled the PR numbers that are stalled
 * @param sinks.superseded the PR numbers blocked by a superseding gate
 * @param sinks.neverScheduled the PR numbers GitHub never scheduled a run for
 */
function reportExaminedPr(result: ReturnType<typeof examinePr>, sinks: { stalled: number[]; superseded: number[]; neverScheduled: number[]; }) {
  if (result.superseded) reportBlocked(result.superseded, sinks.superseded);
  if (result.neverScheduled) reportNeverScheduled(result.neverScheduled, sinks.neverScheduled);
  if (result.conflicting) reportStalled(result.conflicting, sinks.stalled);
}

function reportBlocked(blocked: { number: number; reason: string; }, numbers: number[]) {
  console.log(`#${blocked.number} BLOCKED -- ${blocked.reason}`);
  numbers.push(blocked.number);
}

function reportNeverScheduled(flagged: { number: number; reason: string; }, numbers: number[]) {
  console.log(`#${flagged.number} NEVER_SCHEDULED -- ${flagged.reason}`);
  numbers.push(flagged.number);
}

function reportStalled(stalled: { number: number; reason: string; files: string[]; }, numbers: number[]) {
  console.log(`#${stalled.number} STALLED -- ${stalled.reason}`);
  console.log(`  conflicting: ${stalled.files.join(", ")}`);
  numbers.push(stalled.number);
}

/**
 * The one summary line for the never-scheduled check. It is printed whether or not anything was found, so an empty result is not silence.
 *
 * @param flagged the PR numbers GitHub never scheduled a run for
 */
export function neverScheduledLine(flagged: number[]): string {
  return flagged.length === 0
    ? "QUEUE: nothing open with zero scheduled runs -- every open, non-draft PR past the scheduling-jitter "
      + "floor has at least one check run."
    : `QUEUE: ${flagged.length} GitHub never scheduled a run for: ${flagged.join(" ")}`;
}

/**
 * The one summary line for the superseded-gate check, stated whether or not anything was found.
 *
 * @param blocked the PR numbers blocked by a superseding gate
 */
export function supersededLine(blocked: number[]): string {
  return blocked.length === 0
    ? "QUEUE: nothing blocked by a superseding gate -- no armed PR's newest gate failed after an older one succeeded."
    : `QUEUE: ${blocked.length} blocked by a superseding gate: ${blocked.join(" ")}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
