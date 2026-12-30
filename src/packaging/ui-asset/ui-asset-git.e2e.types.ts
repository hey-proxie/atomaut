import type { TagGit } from "../../../scripts/ui-asset/ui-asset-program.ts";

/** One history the contract cases read: its folder, what answers for git over it, and the commits the history made. */
export type ContractWorld = { dir: string; asked: TagGit; first: string; merge: string; release: string };

/** Builds a fresh contract world for each case that reads one. */
export type WorldMaker = () => ContractWorld;
