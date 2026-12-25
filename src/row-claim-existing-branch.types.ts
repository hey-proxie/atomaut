/** A scratch repository the suite makes: its directory, its checkout, and the tree a claim may create beside it. */
export type ScratchRepository = { dir: string; checkout: string; tree: string };

/** A piece of work done in a scratch repository. */
export type ScratchAct = (fx: ScratchRepository) => void;

/** What a local branch is seeded with: whether it is pushed to origin. */
export type BranchSeed = { push: boolean };

/** What a claim in this suite is given: the branch it asks for, the records it reads, and whether it loses. */
export type ClaimInOptions = { branch: string; records: string[]; order?: string[]; lose?: boolean };

/** A claim that is refused: the branch it asks for, the records it reads, and the reason patterns it must match, each with its message. */
export type Refusal = { name: string, seed: ScratchAct, branch: string, records: string[], reasons: { pattern: RegExp, message?: string }[] };

/** The reason a claim gives when it is refused. */
export type ClaimReason = { reason: string };
