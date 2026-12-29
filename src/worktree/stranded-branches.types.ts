import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { CommandRun } from "./carry-branch.types.ts";
import type { decideForPR, prForDecision } from "./stranded-branches/sweep-decision.ts";

/** Receives one line of text: the sink for normal or error output. */
export type LineSink = (line: string) => void;

/** The head branches of the PRs read so far, with the calls spent and the PR rows counted. */
export type HeadRefs = { refs: Set<string>; calls: number; prs: number; };

/** The head branches of every PR, and the pushed branches the audit compares them with. */
export type PushedAndPRs = { pushed: string[]; prs: HeadRefs; };

/** A pushed branch that has no PR and carries commits main lacks. */
export type StrandedCandidate = { branch: string; aheadCount: number; };

/** The state of the walk over the PR pages: the refs so far, and whether the last page was short. */
export type HeadWalk = HeadRefs & { last: boolean; };

/** One page of PR head refs to read, and the code host's runner when one is given. */
export type HeadPageRequest = { gh?: RowsRun; page: number; };

/** The code host's runner, when one is given. */
export type GhDependencies = { gh?: RowsRun; };

/** The git runner, when one is given. */
export type RunDependencies = { run?: CommandRun; };

/** The git runner and the error sink the listing reads the pushed branches with. */
export type ListingDependencies = { run: CommandRun; gh?: RowsRun; err: LineSink; };

/** The git runner and the error sink the per-branch commit counts are read with. */
export type StrandedDependencies = { run: CommandRun; err: LineSink; };

/** The inputs of recording how far one branch is ahead of main. */
export type AheadCountRecord = { counts: Map<string, number>; branch: string; run: CommandRun; err: LineSink; };

/** The inputs of the audit report: the candidates, the pushed count and both output sinks. */
export type AuditReport = { candidates: StrandedCandidate[]; pushedCount: number; out: LineSink; err: LineSink; };

/** The options of `main` beyond argv: the runners and the output sinks, each defaulting to the real one. */
export type MainDependencies = { run?: CommandRun; gh?: RowsRun; out?: LineSink; err?: LineSink; };

/** The inputs of the `--dry-run` and `--close` half: the code host's runner and where errors go. */
export type SweepCommandDependencies = { gh?: RowsRun; err: LineSink; };

/** The settings of one sweep that may close PRs. */
export type SweepOptions = { close: boolean; maxAgeHours: number; gh?: RowsRun; };

/** The options of a sweep: the measuring moment, the age line, whether to close, and the code host's runner. */
export type PullRequestsSweepOptions = { now?: Date; maxAgeHours?: number; close?: boolean; gh?: RowsRun; };

/** What a sweep attempt came to: undefined when it finished, or the error it stopped on. */
export type SweepOutcome = { error: unknown; };

/** An error that carries the exit code the command should end with. */
export type ExitCodedError = Error & { exitCode: number; };

/** A PR the sweep decided on, with the decision and the PR as the decision read it. */
export type DecidedPR = { pr: ReturnType<typeof prForDecision>; decision: ReturnType<typeof decideForPR> };

/** The decisions over the open PRs: all of them, and the ones to close. */
export type DecisionSet = { decided: DecidedPR[]; closing: DecidedPR[]; };

/** The inputs of deciding on the open PRs. */
export type OpenPRDecisionInput = { run: RowsRun; now: Date; maxAgeHours: number; };

/** The inputs of reporting the decisions: the decisions, the age line and whether closing is on. */
export type DecisionReport = DecisionSet & { maxAgeHours: number; close: boolean; };

/** The inputs of closing the PRs that were decided on. */
export type ClosingRun = { closing: DecidedPR[]; run: RowsRun; };

/** The state shared by the steps that close one PR: the code host's runner and the numbers closed so far. */
export type CloseCall = { run: RowsRun; closed: number[]; };

/** The inputs of closing one PR by number. */
export type CloseCheckoutCall = CloseCall & { number: number; };

/** The write that failed during a close, with the PRs already closed when it failed. */
export type SweepFailure = { closed: number[]; number: number; commented: boolean; error: unknown; };

/** An error that may carry the exit code the command should end with. */
export type MaybeExitCodedError = Error & { exitCode?: number; };

/** A PR as the stale-closure comment reads it. */
export type ClosingPR = { number: number; headRefName: string; };

/** The input the decision reads for one open PR: its number, age and merge state. */
export type PullRequestDecisionInput = KeepReasonInput & { number: number; ageHours: number; };

/** The merge-state fields that can keep a PR open no matter its age. */
export type KeepReasonInput = { isDraft?: boolean; labels?: string[]; checksGreen?: boolean; behind?: number; };

/** A decision to close a PR, with the reason it gives. */
export type ClosePRDecision = { action: "close"; why: string; };

/** A decision to keep a PR open, with the reason it gives. */
export type KeepPRDecision = { action: "keep"; why: string; };

/** The decision for one open PR. */
export type PRDecision = ClosePRDecision | KeepPRDecision;

/** The inputs of a lifetime limit: the age line in hours. */
export type AgeLimit = { maxAgeHours: number; };
