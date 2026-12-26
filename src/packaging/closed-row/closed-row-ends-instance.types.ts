import type { closedClaimsWhenWorkerListed } from "../../work-gate/tick.ts";

/** A release order the gate hands back for a closed claim: the session, the cause, and the release it asks for. */
export type ClosedClaimOrder = { session: string; cause: string; causeKey: string; release?: { row: number; session: string; why: string; interrupt?: boolean;
  branch: string | null; worktree: string | null } };

/** The switches of one performer run: whether the holder is a spare, and whether herdr refuses the interrupt. */
export type PerformerOptions = { spare?: boolean; interruptFails?: boolean };

/** One spare-ledger line a release writes: the role it is for, and the release reason, when there is one. */
export type SpareCycle = { role: string; released?: string };

/** One `gh` call the executor census records: its arguments, and the repository it was aimed at. */
export type RecordedCall = { args: string[]; repo: string | undefined };

/** A row a listed worker's fixture holds in the fake code host: its state, labels, and the pull requests that cross-reference it. */
export type IssueFixture = { number: number; state: string; labels: string[]; pulls?: { number: number; head: string; }[] };

/** What the follow-up reads answer for the closed claims: the claims read, and the labels read beside them. */
export type FollowUpsRead = { closedClaims: ReturnType<typeof closedClaimsWhenWorkerListed>; closedClaimLabels: unknown };

/** What the follow-up reads answer for the closed claim labels alone. */
export type ClosedClaimLabelsRead = { closedClaimLabels: unknown };
