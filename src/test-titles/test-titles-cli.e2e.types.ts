import type { Files } from "../packaging/titles-git-memory/titles-git-memory.test.support.types.ts";
import type { TitlesGit } from "./test-titles-cli.types.ts";

/** The two sides of the contract's repository: the files of `main`, the files of the branch, and the files `main` gains after the branch left. */
export type Contract = { base: Files; head: Files; later: Files };

/** A repository the contract runs in: the git that answers for it and the revision its branch left from. */
export type TitlesWorld = { git: TitlesGit; base: string };

/** Makes a fresh world for each case of the contract. */
export type WorldMaker = () => TitlesWorld;
