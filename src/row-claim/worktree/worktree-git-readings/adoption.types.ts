import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";

/** The adoption a claim asks for: its branch, its worktree and the session it adopts. */
export type AdoptionTarget = { branch: string; worktree: string; adopt: string; };

/** The reads an adoption makes: the runner, whether a path exists, and who stamped a worktree. */
export type AdoptionReads = { run: typeof defaultRun; exists: (path: string) => boolean; owner: (worktree: string) => string | null; };

/** A worktree whose stamp is not the session the claim adopts. */
export type WrongStamp = { worktree: string; adopt: string; who: string | null; };

/** A worktree and the branch a claim names for it. */
export type TreeOnBranch = { worktree: string; branch: string; };

/** The facts a claimant's own tree is judged on for its refusal remedy. */
export type OwnTreeFacts = { worktree: string; branch: string; who: string | null; mySession?: string; };
