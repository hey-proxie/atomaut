import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { runBatch } from "../work-gate/reads/read-memo-and-exit/first-wave-batch.ts";
import type { GhRunner } from "./claim-b4-eligibility.types.ts";
import type { LaneStandIn } from "./index.types.ts";

/** What a claim record comment is written with: its session, the branch and worktree it names, and its scope. */
export type ClaimRecordWriteInput = { session: string; branch?: string; worktree?: string; scope: string | null; };

/** What a claim's labels are written with: the session, the labels it adds, the writes so far, the batch that creates labels, and the repository. */
export type ClaimLabelsInput = { mySession: string; extraLabels: string[]; landed: string[]; labelBatch?: typeof runBatch; repo?: string; };

/** Whether a claim's labels were refused, and why. */
export type ClaimLabelsOutcome = { refusal: string | null; };

/** The labels a claim sets: the labels the row carries when it is read, the labels the claim makes, the writes so far, and the repository. */
export type SetClaimLabelsInput = { read: string[]; claimLabels: string[]; landed: string[]; repo: string; };

/** The lane a claim is decided in: the row, the stand-ins that reserve it, and the time. */
export type ClaimLane = { row?: number; standIns?: readonly LaneStandIn[]; now?: number; };

/** The stand-ins that reserve a row, and the row they reserve it for. */
export type LaneStandIns = { row?: number; standIns?: readonly LaneStandIn[]; };

/** Whether a claim may proceed, or the reason it may not. */
export type ClaimDecision = { proceed: true; } | { proceed: false; reason: string; };

/** Whether a session is a persistent seat, which claims no row. */
export type PersistentFlag = { persistent: boolean; };

/** Whether a claim checks its tests-first line. */
export type TestsFirstSetting = { enabled: boolean; };

/** A claim refused for a row, and the reason it was refused. */
export type RowRefusal = { claimed: false; reason: string; };

/** The inputs of a pre-write check: the row, its session, what it was before, the drain and the instance, and the settings of the claim. */
export type PreWriteInputs = {
  issueNumber: number; mySession: string; before: { labels: string[]; }; drained: readonly string[];
  instance: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; blockedBy?: string; repo?: string; testsFirst?: boolean;
};

/** What a pre-write check says: the refusal, if any, the blocked-by note, and the scope. */
export type PreWriteVerdict = { refusal: RowRefusal | null; blockedByNote: string | null; scope: string | null; };

/** What a row's claim is asked with: the session, the drain, the row, the instance, its body, its repository, and the reads it makes. */
export type RowOutcomeInput = { mySession: string; drained: readonly string[]; issueNumber: number; instance: { spare: boolean; rows: readonly number[]; }; body: string | null; repo: string; adoptedBranch?: string; blockedBy?: string; preWrite: RowsRun; };

/** What a row's claim answers: a refusal with no scope, or the blocked-by note to write. */
export type RowOutcome = { refusal: RowRefusal; blockedByNote: null; scope: null; } | { blockedByNote: string | null; };

/** What a row's blocked-by edge is asked with: the session, the row, the reason it is ineligible, and the blocked-by it names. */
export type EligibilityInput = { issueNumber: number; mySession: string; ineligible: string; blockedBy: string | undefined; };

/** The reads a blocked-by override makes: the run they are handed, and the repository the row is in. */
export type EligibilityDependencies = { ghRun: GhRunner; repo?: string; };

/** Whether a row is eligible through its blocked-by override, and the note it gives when it is. */
export type BlockedByEligibility = { proceed: true; blockedByNote: string | null; } | { proceed: false; reason: string; };

/** The reads of a row's held rows: the run they are handed, and the repository the row is in. */
export type HeldRowsRead = { run: GhRunner; repo: string; };
