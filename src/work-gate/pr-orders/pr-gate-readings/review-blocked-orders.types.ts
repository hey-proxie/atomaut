/** A blocked pull request the review gate reports: its number, the code it is blocked by and why, and who owns it. */
export type ReviewBlockedRow = { number: number; code: string; why: string; session: string | null; head?: string; refusedAt: string | null; patchUnchanged: boolean | null; };

/** The order a set of review-blocked pull requests produces. */
export type ReviewBlockedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The owner fields of a blocked pull request: its code and the session that owns it. */
export type BlockedOwner = { code: string; session: string | null; };

/** A blocked pull request as the set orders read it: its number, repository, code, why, and whether its refusal was lifted. */
export type ReviewBlockedSetRow = { number: number; repoKey?: string; code: string; why: string; refusalLifted?: boolean; };

/** A refusal's lift state, for the note that says whether it was lifted. */
export type RefusalLift = { refusalLifted?: boolean; };

/** A blocked pull request an owner's order is built from. */
export type OwnedBlockedRow = { number: number; repoKey?: string; code: string; session: string | null; head?: string; refusedAt: string | null; patchUnchanged: boolean | null; };

/** A pull request the review gate refused: its number, where it lives, its head and when it was refused. */
export type RefusedPull = {
  number: number; repo?: string; repoKey?: string; head?: string; refusedAt: string | null; patchUnchanged: boolean | null;
  refusalLifted?: boolean;
};
