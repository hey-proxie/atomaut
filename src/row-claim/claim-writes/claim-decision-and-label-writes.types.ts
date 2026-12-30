import type { runBatch } from "../../work-gate/reads/read-memo-and-exit/first-wave-batch.ts";
import type { LaneStandIn } from "../index.types.ts";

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
