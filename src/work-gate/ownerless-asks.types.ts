import type { DeclaredIdentities } from "../review/review-trust.ts";

/**
 * Why one pull request is asked of `OWNERLESS_ASK_SESSION`, and since when. `reason` is the stall it is asked for,
 * `source` the owner rung it was found under, `minutes` how long that has held (`null` when no time was read), `mention` the pull request's name.
 */
export type OwnerlessAsk = { reason: string; source: string; minutes: number | null; mention: string; number: number; repo: string; };

/** The options of the ownerless scan: the required checks, the clock and the identities the org declares. */
export type OwnerlessScanOptions = { required?: string[] | null; nowMs?: number; declared?: DeclaredIdentities };

/** The options of `ownerlessAskOf`: the pull request, the required checks, the clock and the identities the org declares. */
export type OwnerlessAskOptions = { pr: any; required: string[] | null; nowMs: number; declared?: DeclaredIdentities };

/** The options of `redStallAsk`: the stall reason, the owner rung, the required checks and the clock. */
export type RedStallAskOptions = { reason: string; source: string; required: string[] | null; nowMs: number };

/** The options of `approvedUnqueuedAsk`: the stall reason, the owner rung and the clock. */
export type ApprovedUnqueuedAskOptions = { reason: string; source: string; nowMs: number };

/** The options of `stalledSinceMs`: the pull request, the stall reason, the required checks and the clock. */
export type StalledSinceOptions = { pr: any; reason: string; required: string[] | null; nowMs: number };

/** An order for an approved pull request out of the queue, addressed to the ownerless-ask session. */
export type UnarmedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
