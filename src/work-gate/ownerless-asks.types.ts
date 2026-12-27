/**
 * Why one pull request is asked of `OWNERLESS_ASK_SESSION`, and since when. `reason` is the stall it is asked for,
 * `source` the owner rung it was found under, `minutes` how long that has held (`null` when no time was read), `mention` the pull request's name.
 */
export type OwnerlessAsk = { reason: string; source: string; minutes: number | null; mention: string; number: number; repo: string; };

/** An order for an approved pull request out of the queue, addressed to the ownerless-ask session. */
export type UnarmedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
