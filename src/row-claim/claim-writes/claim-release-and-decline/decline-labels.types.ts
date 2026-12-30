import type { ClaimStatus } from "../../claim-record-reading.types.ts";
import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import type { IssueClaim, Tracker } from "../../claim-runners-and-vocabulary.types.ts";
import type { recordPredecessorGone, removeClaimedWorktree } from "../../worktree/claim-worktree-removal.ts";
import type { moveProjectStatus } from "../claim-project-status.ts";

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
