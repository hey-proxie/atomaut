import type { CheckGit } from "./check-gate.types.ts";

export type World = Readonly<{ git: CheckGit; repository: () => string; commit: (root: string) => void }>;

/** Makes a world for one case. */
export type WorldMaker = () => World;

/** One case of the contract, run on a world. */
export type WorldCase = (world: World) => void;
