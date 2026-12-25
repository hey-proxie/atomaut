import type { WorktreeGit, Recovery, ReportedWorktree } from "./index.types.ts";
import type { recordRemoval, claimRefusal } from "../worktree/worktree-removal.ts";
import type { RemovalRecord } from "../worktree/worktree-removal-log.types.ts";
/** The seams a removal runs through: the git reader, the remove call and the log writer. */
export type RemovalSeams = { git: WorktreeGit; remove: (path: string, dependencies: { git: WorktreeGit; }) => void; record: typeof recordRemoval; };
/** The fields of one removal-log line: the path, the branch, who asked and why. */
export type RemovalLine = Pick<RemovalRecord, "path" | "branch" | "caller" | "reason">;
/** The options one removal takes: the claim check, dry run, the git reader, the remove call, the recovery and the clock. */
export type RemovalDependencies = Omit<RemovalSeams, "record"> & { record?: typeof recordRemoval; claim?: typeof claimRefusal; dryRun: boolean; recovery?: Recovery | null; now?: number; };
/** What one removal came to: removed, dirty with the reason, or held with the reason. */
export type RemovalOutcome = { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason: string; } | { into: "held"; reason: string; };
/** A dirty tree to recover before its removal: the reported tree, the entries to ignore and its recovery. */
export type RecoveryRequest = { reported: ReportedWorktree; ignorable: string[]; recovery: Recovery; };
/** The refs a tree's uncommitted edits were pinned under, and the commit that holds them. */
export type PinnedEdits = { salvaged: string[] | undefined; edits: string | null; };
/** What claiming and removing one worktree came to: removed, dirty with an optional reason, or held with its reason. */
export type ClaimThenRemoveOutcome = { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason?: string; } | { into: "held"; reason: string; };
/** An optional reason a removal records. */
export type ReasonOption = { reason?: string; };
/** Whether a removal finished (`done`), or stopped, and whether the removal log holds a line about the stop (`logged`). */
export type RemovalStep = { done: true; } | { done: false; logged: boolean; };
/** The clock a removal by recovery reads. */
export type RecoveryClock = { now: number; };
/** A removal that is logged under the given line. */
export type LoggedRemoval = { line: RemovalLine; };
/** Why a tree's work could not be pinned. */
export type PinRefusal = { reason: string; };

/** What a recovery removal discards: the reported tree, the entries to ignore, what was pinned, the edits and the reason. */
export type DiscardRequest = { reported: ReportedWorktree; ignorable: string[]; salvaged: string[] | undefined; edits: string | null; reason: string; };
