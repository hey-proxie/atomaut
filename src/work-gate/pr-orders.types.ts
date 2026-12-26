import type { DeclaredIdentities, ReviewTrust } from "../review/review-trust.ts";
import type { OwnerlessAsk } from "./ownerless-asks.types.ts";

/** The seams of `withholdOutsideFollowUps`: the declared identities, the asks by subject, and the subjects whose verdict still wakes its reader. */
export type WithholdSeams = { declared: DeclaredIdentities; asks?: Map<string, OwnerlessAsk>; wakes?: ReadonlySet<string>; };

/** The clock a pull request's orders are read at, with the flags' readings that may go with it. */
export type PullRequestClock = { nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; sameHeadRefail?: boolean; identities?: DeclaredIdentities; };

/** The seams of `perPullRequestOrders`: the base branch's tip, and the clock or the clock with the flags' readings. */
export type PerPullRequestSeams = { baseTip?: any; now?: number | PullRequestClock; };

/** The base branch's tip: its sha and its date. */
export type BaseTip = { sha: string; date: string; };

/** The flags a draft's order reads: the row-review skill, and the same-head refail. */
export type DraftFlags = { rowReviewSkill?: boolean; sameHeadRefail?: boolean };

/** The options of `draftOrder`: the required checks, the base branch's tip, the flags and whether the pull request is inside the org or outside it. */
export type DraftOrderOptions = { required?: string[] | null; baseTip?: BaseTip | null; flags?: DraftFlags; trust?: ReviewTrust };

/** The wait a pull request's review is asked at, and the head it is asked of. */
export type WaitAndHead = { wait: "settled" | "running"; head: string; };

/** The options of `reviewRequestOrder`: the required checks, whether the pull request is inside the org or outside it, and the row-review skill flag. */
export type ReviewRequestOptions = { required: string[] | null; trust: ReviewTrust; rowReviewSkill?: boolean; };

/** The options of `awaitingVerdictOrder`: whether the pull request is inside the org or outside it, and the row-review skill flag. */
export type AwaitingVerdictOptions = { trust: ReviewTrust; rowReviewSkill?: boolean; };

/** The options a test's pull request is built with: its rollup, its check markers and their head, and its head and draft state. */
export type PullRequestOptions = { rollup?: any[]; markers?: Record<string, string>; markersHead?: string; head?: string; };
