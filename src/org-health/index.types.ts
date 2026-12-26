/** Reads a file's text by its path; throws when the file cannot be read. */
export type ReadText = (path: string) => string;

/** Runs `gh` or `git` with its arguments and answers its output. */
export type RunCommand = (commandArguments: string[]) => string;

/** Writes one line of a tick's log, stderr by default. */
export type LogLine = (line: string) => void;

/**
 * `detail` is one line: for `unknown` it is WHY, for `tripped` the numbers. `firstTrippedAt` is epoch ms; a tripped reading whose own source carries no time gives `null`, and a reading with no trip (`clear`, `unknown`) leaves it out.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a tripped reading whose source carries no time gives firstTrippedAt null (board-truth-and-access-readings.ts), and the clear() and unknown() helpers in thresholds.ts leave it out
export type Reading = { signal: string, status: "tripped" | "clear" | "unknown", detail: string, firstTrippedAt?: number | null, discriminator?: string, prompt?: string,
  /** agent-org#887: TRIPPED and raised as an incident only -- `orgHealthOrders` makes no order of it, so `ceo` is not woken by it (a first failed release, until a second follows) */
  incidentOnly?: true };

/** The verdict of the tool-version agreement read, as `tool-version-agreement.ts` gives it. */
export type ToolAgreement = import("../lib/test-runs/runner-comparison.types.ts").Agreement;

/**
 * One open PR whose required check has settled red. `owner` is `null` when NOBODY could be named (`ownerOfPr`'s last rung). `redSince` is when the head's first failing check finished, `null` when no check carried a time. `ownerCommentAts` are the times of comments from the account that opened the PR, all of them: the leaf asks which fall after the red began.
 */
export type RedPr = { number: number | string, owner: string | null, redSince: number | null, ownerCommentAts: number[] };

/** agent-org#1538 (a11ign#5528): one open PR whose red is review-gated. `redSince` is as `RedPr`'s; `reviewerOrdered` is whether a reviewer was ordered at its head. */
export type ReviewGatedPr = { number: number | string, redSince: number | null, reviewerOrdered: boolean };
