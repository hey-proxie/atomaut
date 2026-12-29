import type { PullState } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import type { StackBaseFile } from "../stacked-pulls/stack-rebase.types.ts";
import type { GitSync } from "./index.types.ts";

/** Reads the pull requests, open, merged and closed, whose head is `branch` of `repository`, and throws when they cannot be read. */
export type BranchPullsReader = (repository: string, branch: string) => PullState[];

/** What a run's context gains when its tree was built on another branch: that base, or nothing. */
export type StackedBaseField = { stackBase?: StackedBase };

/** The branch this tree was built on, as `stack-base.json` records it, and the read of that branch's pull requests (HEY-567). */
export type StackedBase = Readonly<Pick<StackBaseFile, "branch" | "sha"> & { pulls: BranchPullsReader }>;

/** What the stacked base check is made on: the `gh pr` subcommand, its args, the recorded base (absent is none) and `git`. */
export type StackedBaseInputs = { mode: string; rest: string[]; base: StackedBase | undefined; git: GitSync };

/** What a recorded base is read with: the args of the create, the base and `git`. */
export type RecordedBaseInputs = { rest: string[]; base: StackedBase; git: GitSync };

/** The recorded base with what its refusals and notes name: the repository it was asked of, and `git`. */
export type BaseAsked = { base: StackedBase; repository: string; git: GitSync };
