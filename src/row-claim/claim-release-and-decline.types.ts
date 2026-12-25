import type { defaultRun } from "./claim-runners-and-vocabulary.ts";
import type { moveProjectStatus } from "./claim-project-status.ts";
import type { fetchClaimComments } from "./claim-record-reading.ts";
import type { removeClaimedWorktree, recordPredecessorGone } from "./claim-worktree-removal.ts";
import type { runBatch } from "../work-gate/reads/read-memo-and-exit.ts";
import type { IssueClaim, Tracker } from "./claim-runners-and-vocabulary.types.ts";
import type { ClaimStatus } from "./claim-record-reading.types.ts";
import type { TrackerDeclaration } from "./index.types.ts";

/** What a decline did, or the reason it did not: whether the row was restored to ready, blocked, closed, and whether its Status moved. */
export type DeclineResult =
  | { declined: true; restoredReady: boolean; blocked: boolean; closed: boolean; statusMoved: true; }
  | { declined: true; restoredReady: true; blocked: false; closed: false; statusMoved: false; notOnBoard: boolean; statusReason: string; }
  | { declined: false; reason: string; };

/** The options of a decline: the reads and writes it makes, all optional. */
export type DeclineOptions = {
  run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; blockedReason?: string;
  removeWorktree?: typeof removeClaimedWorktree; keepWorktree?: boolean; predecessorGone?: boolean; answer?: string;
  fetchComments?: typeof fetchClaimComments; recordGone?: typeof recordPredecessorGone; tracker?: Tracker;
};

/** The claim status a decline checks ownership with: whether the row is claimed, and the sessions holding it. */
export type OwnershipStatus = { claimed: boolean; sessions: string[]; };

/** What the objects a claim recorded are, as a release reads them: the branch, the worktree, and whether it named nothing. */
export type ReleasedRecord = { branch: string | null; worktree: string | null; nothing?: true; };

/** What a release is made from: the decline's settings, the reads it made and the writes so far. */
export type ReleaseInputs = {
  run: typeof defaultRun; moveStatus: typeof moveProjectStatus; blockedReason?: string;
  removeWorktree: typeof removeClaimedWorktree; keepWorktree: boolean; predecessorGone: boolean; answer?: string; mySession: string;
  before: IssueClaim; status: ClaimStatus; recorded: ReleasedRecord;
  landed: string[]; recordGone: typeof recordPredecessorGone; tracker?: Tracker;
};

/** A release's view of the row: whether it is closed, and the repository it is in. */
export type OnRow = { isClosed: boolean; repo: string; };

/** The inputs of `declineAddLabels`: what the row is, what it was, and why the decline happens. */
export type AddLabelsInput = { isClosed: boolean; wasReady: boolean; blockedReason: string | undefined; answer?: string; keepsState?: boolean; };

/** The labels a decline adds, and whether the row is restored to ready. */
export type AddLabels = { restoreReady: boolean; addLabels: string[]; };

/** Whether the row was ready before the claim. */
export type WasReady = { wasReady: boolean; };

/** A label edit: the labels to remove and the labels to add. */
export type LabelEdit = { removeLabels: string[]; addLabels: string[]; };

/** Where a label edit is written: the writes so far, whether the row is closed, and the repository it is in. */
export type LabelWrite = { landed: string[]; closed: boolean; repo?: string; };

/** A label edit with the labels the row carries when it is read back. */
export type UnlandedEdit = { removeLabels: string[]; addLabels: string[]; after: string[]; };

/** The release record of a row: the session that released it, and what the claim recorded. */
export type ReleaseRecordInput = { session: string; recorded: ReleasedRecord; };

/** The inputs of `declineVerdict`: the row, what it is in, and the Status move and tracker it uses. */
export type DeclineVerdictInput = { issueNumber: number; isClosed: boolean; restoreReady: boolean; blockedReason: string | undefined; moveStatus: typeof moveProjectStatus; tracker?: Tracker; };

/** Where a row's labels are read from: the repository, and the declaration to name a missing row from. */
export type LabelsWhere = { repo?: string; declaration?: TrackerDeclaration; };

/** The repository a row is read from, and the declaration to name a missing row from. */
export type RowWhere = { repo: string; declaration?: TrackerDeclaration; };

/** A row that could not be read: the repository it was read from, and the error it failed with. */
export type MissingRowCause = { repo: string; cause: unknown; };

/** The batch that creates labels together, and the repository they are created in. */
export type LabelEnsure = { batch?: typeof runBatch; repo?: string; };

/** An action whose result is given back, as it is run inside a write that can fail partway. */
export type LandedAct<T> = () => T;

/** What a claim record comment says: its session, the objects it names, its scope, and whether it releases the row. */
export type ClaimRecordCommentInput = { session: string; branch?: string | null; worktree?: string | null; nothing?: string | null; scope?: string | null; released?: boolean; };

/** The objects a claim record names: its branch, its worktree and the reason it names nothing. */
export type RecordedObjectsInput = { branch?: string | null; worktree?: string | null; nothing?: string | null; };
