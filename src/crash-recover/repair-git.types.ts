import type { Git } from "./git-repair.types.ts";

/** One checkout the contract runs against: its stand-in git, and the folder it is in. */
export type CheckoutWorld = { git: Git; clone: string };

/** Makes one checkout world for a case: a fresh one each call. */
export type CheckoutWorldMaker = () => CheckoutWorld;
