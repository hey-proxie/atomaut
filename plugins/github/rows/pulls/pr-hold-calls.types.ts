import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The edit that adds or removes a hold label on a pull request, and the description a label made for it carries. */
export type HeldPullLabelEdit = { repo: string; number: number; label: string; how: "add" | "remove"; createdWith?: string; run: RowsRun };

/** The arguments of a label that is made when it is missing, and then the edit is tried again. */
export type LabelCreateThenRetryArguments = { repo: string; label: string; description: string; run: RowsRun; retry: () => void };

/** A call that is tried once, whose answer is kept, or `null` when it throws. */
export type ReadAttempt<T> = () => T;

/** The arguments of a pull request read or edit that may name its repository: the number, the repository when it is not the checkout's, and the executor. */
export type HeldPullRunArguments = { number: number; repo?: string; run: RowsRun };

/** A closing reference of a hold's target, with the repository the pull request is in. */
export type HoldClosingReference = { number: number; repository?: { name?: string; owner?: { login?: string } } };

/** A pull request's answer as far as its labels are read: the labels, when the answer carries them. */
export type PullLabelsRead = { labels?: unknown };
