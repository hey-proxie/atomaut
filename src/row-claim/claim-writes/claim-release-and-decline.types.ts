import type { fetchClaimComments } from "../claim-record-reading.ts";
import type { defaultRun } from "../claim-runners-and-vocabulary.ts";
import type { Tracker } from "../claim-runners-and-vocabulary.types.ts";
import type { recordPredecessorGone, removeClaimedWorktree } from "../worktree/claim-worktree-removal.ts";
import type { moveProjectStatus } from "./claim-project-status.ts";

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

/** The inputs of `declineVerdict`: the row, what it is in, and the Status move and tracker it uses. */
export type DeclineVerdictInput = { issueNumber: number; isClosed: boolean; restoreReady: boolean; blockedReason: string | undefined; moveStatus: typeof moveProjectStatus; tracker?: Tracker; };

/** An action whose result is given back, as it is run inside a write that can fail partway. */
export type LandedAct<T> = () => T;
