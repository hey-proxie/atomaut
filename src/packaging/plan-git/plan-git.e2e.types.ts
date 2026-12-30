import type { BenchGit } from "../../../scripts/check-changed/plan-git.ts";

/**
 * A world the contract cases run in: `main` holds `base`, then a merge of `side` (which edits `a.ts`), then `tip`; `feature` leaves at `base` and commits `feature.ts`. The checkout is on `feature`, with `b.ts` edited, `gone.ts` deleted
 * and `loose.ts` untracked, none committed.
 */
export type World = { root: string; git: BenchGit; base: string; side: string; merge: string; tip: string; feature: string };

/** The acts a repository is built with, in either world. */
export type Acts = { commit: (message: string) => string; branch: (name: string, from: string) => void; checkout: (name: string) => void; merge: (name: string) => string };

/** Makes a fresh world for one run of the cases. */
export type WorldMaker = () => World;
