import type { GitRunner } from "./index.types.ts";

/** One check run on a PR's head: its name, its conclusion, and when it ran. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's statusCheckRollup mixes check runs, whose conclusion, startedAt, completedAt and detailsUrl are null while they run, with commit statuses (StatusContext) that have none of these keys
export type CheckRun = { name?: string, conclusion?: string | null, completedAt?: string | null, startedAt?: string | null, detailsUrl?: string | null };

/** An open PR as this check reads it: its head commit, its auto-merge request, its check runs, and whether it is a draft. */
export type QueuedPr = { number: number, headRefOid: string, autoMergeRequest: { enabledAt: string } | null, statusCheckRollup: CheckRun[] | null, isDraft?: boolean };

/** A PR named by a check, with the reason it was named. */
export type PrFinding = { number: number; reason: string; };

/** A PR whose head is in conflict with origin/main, with the reason and the conflicting paths. */
export type ConflictFinding = PrFinding & { files: string[]; };

/** What examining one PR found: each kind of finding if there is one, and whether the PR was examined at all. */
export type ExamineResult = {
  conflicting?: ConflictFinding;
  superseded?: PrFinding;
  neverScheduled?: PrFinding;
  examined: boolean;
};

/** The PR numbers recorded under each kind of finding. */
export type FindingSinks = { stalled: number[]; superseded: number[]; neverScheduled: number[]; };

/** A verdict: whether the PR is stalled, the code that names the verdict, and the reason in words. */
export type StallVerdict = { stalled: boolean; code: string; reason: string; };

/** The age of something, against the threshold it is measured against, in milliseconds. */
export type AgeAgainstThreshold = { ageMs: number; thresholdMs: number; };

/** The input of the never-scheduled verdict: whether the PR is a draft, the age of its head, and its check run count. */
export type NeverScheduledInput = { isDraft: boolean; ageMs: number; checkRunCount: number; thresholdMs?: number; };

/** A PR and whether it is armed for auto-merge. */
export type ArmedPr = { pr: QueuedPr; armed: boolean; };

/** A PR, the moment of the check, and the git runner the check reads through. */
export type PrCheckInput = { pr: QueuedPr; now: number; runGit: GitRunner; };

/** A PR with its armed flag, read through a git runner at a given moment. */
export type ArmedPrCheckInput = ArmedPr & { now: number; runGit: GitRunner; };

/** The inputs of the superseding-gate verdict: whether armed, and the check runs on the head. */
export type GateRunsInput = { armed: boolean; runs: CheckRun[] | null; };

/** The verdict of a superseding-gate check: its code, and the reason in words. */
export type SupersedingGateVerdict = { code: "NOT_ARMED" | "NO_GATE" | "RUNNING" | "GREEN" | "RED" | "UNORDERED" | "SUPERSEDED"; reason: string; };

/** The verdict of a gate that did not succeed: red alone, or unordered or superseded by an earlier success. */
export type FailedGateVerdict = { code: "RED" | "UNORDERED" | "SUPERSEDED"; reason: string; };

/** The verdict of a gate that failed after an earlier one succeeded: unordered, or superseded. */
export type SupersessionVerdict = { code: "UNORDERED" | "SUPERSEDED"; reason: string; };

/** The inputs of judging a failed gate: its check runs, the newest of them, and its conclusion. */
export type FailedGateInput = { runs: CheckRun[] | null; newest: CheckRun; conclusion: string; };

/** The inputs of ordering two gates: the newest run, the one that succeeded, and the newest conclusion. */
export type SupersessionInput = { newest: CheckRun; succeeded: CheckRun; conclusion: string; };

/** The inputs of the stalled verdict: the PR's armed state and gate conclusion, whether it conflicts, and how long it has been armed. */
export type StalledInput = {
  armed: boolean; gateConclusion: string | null; conflict: boolean; ageMs: number; thresholdMs?: number;
};

/** The output of a git merge-tree check: whether the merge conflicts, and the conflicting paths. */
export type MergeTreeConflict = { conflict: boolean; files: string[]; };

/** A git call that failed, as `execFileSync` reports it: the exit status and whatever it printed. */
export type FailedGitCall = { status?: number, stdout?: string };

/** The head of a PR as a git call reports its committer date: the exit status, and the output when there is one. */
export type HeadDateResult = { status: number; stdout?: string; };

/** Runs git for the committer date of a head: its exit status, and the output when there is one. */
export type HeadDateRunner = (commandArguments: string[]) => HeadDateResult;
