import type { PullState } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import type { PrHead } from "../../pr-open/git-and-row-reads.types.ts";
import type { StackBaseFile } from "../stacked-pulls/stack-rebase.types.ts";
import type { GitSync } from "./index.types.ts";

/** Reads the pull requests, open, merged and closed, whose head is `branch` of `repository`, and throws when they cannot be read. */
export type BranchPullsReader = (repository: string, branch: string) => PullState[];

/** Reads the head of pull request `number` of `repository`, null when the answer names none, and throws when it cannot be read. */
export type PullHeadReader = (repository: string, number: string) => PrHead | null;

/** What a run's context gains when its tree was built on another branch: that base, or nothing. */
export type StackedBaseField = { stackBase?: StackedBase };

/** The code host's reads a recorded base is checked with. */
export type StackedBaseReaders = { pulls: BranchPullsReader; head: PullHeadReader };

/** The branch this tree was built on, as `stack-base.json` records it, and the reads of that branch's pull requests (HEY-567) and of one's head (HEY-601). */
export type StackedBase = Readonly<Pick<StackBaseFile, "branch" | "sha"> & StackedBaseReaders>;

/** What the stacked base check is made on: the `gh pr` subcommand, its args, the recorded base (absent is none) and `git`. */
export type StackedBaseInputs = { mode: string; rest: string[]; base: StackedBase | undefined; git: GitSync };

/** What a recorded base is read with: the args of the create, the base and `git`. */
export type RecordedBaseInputs = { rest: string[]; base: StackedBase; git: GitSync };

/** The recorded base with what its refusals and notes name: the repository it was asked of, and `git`. */
export type BaseAsked = { base: StackedBase; repository: string; git: GitSync };

/** For the tests: what a fake tree holds, the merge bases of `HEAD` and the base's ref (absent is a pruned ref), and which commits each target holds. */
export type Carried = { bases?: string[]; holds: Record<string, string[]> };

/** For the tests: the head of each pull request a test names, by its number. */
export type Heads = Record<string, string>;

/** For the tests: what a create on a recorded base is read with, the tree's `git` and the head of each pull request. */
export type CreateOnTree = { git?: GitSync; heads?: Heads };
