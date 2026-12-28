import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of the arm that follows a create: the arguments the author gave `gh pr create`, and the tree's own branch. */
export type ArmAfterCreateArguments = { rest: readonly string[]; branch: string | null };

/** The arguments of the label that follows a create: the same as the arm's, and the label itself. */
export type LabelAfterCreateArguments = { rest: readonly string[]; branch: string | null; label: string };

/** The arguments of a label that is created: its name, its description, and the repository it is made in when it is not the checkout's. */
export type LabelCreateArguments = { name: string; description: string; repo: string | null };

/** The arguments of a read of whether a label exists in a repository, and the executor that asks. */
export type LabelPresenceArguments = { name: string; repo?: string; run: RowsRun };

/** The arguments of a read of a pull request's head, by its number as a string. */
export type PullHeadArguments = { repo: string; number: string; run: RowsRun };

/** One read of the authoring login: the name it is reported by, and its `gh` arguments. */
export type LoginReadEntry = readonly [string, readonly string[]];

/** The login a read gave, or the failure that says why it gave none. */
export type LoginAnswer = { login: string } | { failure: string };
