import type { TraceEvent } from "../store.ts";

/** `pr` is null both where the row has no closing pull request and where it has one whose repository cannot be read; `unresolved` tells the two apart (agent-org#689), and a row built without it is not. */
export type ClosedRow = { number: number; haiku: boolean; closedAt: number; pr: PullRequestRef | null; unresolved?: boolean };

/** A pull request, by its repository (`owner/name`) and its number. */
export type PullRequestRef = { repo: string; number: number };

/** One closed row's figures, as the report sums them. */
export type RowMeasures = { number: number; haiku: boolean; merged: boolean; rejections: number; compactions: number; oversize: number; turns: number; costUsd: number; unpriced: number; effort: string };

/** One verdict of the stop rule: its letter, whether it tripped (`null` where it cannot decide), and its line. */
export type Verdict = { id: string; tripped: boolean | null; line: string };

/** `repository` as `gh issue list --json closedByPullRequestsReferences` returns it: `{id, name, owner: {id, login}}`, with NO `nameWithOwner` (measured 2026-10-09, agent-org#530). */
export type GhRepository = { nameWithOwner?: string; name?: string; owner?: { login?: string } };

/** A closed issue as `gh issue list` returns it, with its labels and the pull requests that closed it. */
export type GhIssue = { number: number; labels?: { name: string }[]; closedAt: string; closedByPullRequestsReferences?: { number: number; repository?: GhRepository }[] };

/** Runs `gh` with its arguments and returns its stdout. */
export type GhRunner = (arguments_: string[]) => string;

/** The closed rows of a window, and the store the report reads beside them. */
export type ReportInput = { closed: ClosedRow[]; events: TraceEvent[]; now: number };

/** The window's measures: when the first Haiku worker started, the rows closed in it, and each arm's rows. */
export type WindowedMeasures = { started: number | null; inWindow: ClosedRow[]; haiku: RowMeasures[]; other: RowMeasures[] };

/** What a pull request's store events say of its merge and its rejections. */
export type PullOutcome = { merged: boolean; rejections: number };

/** A row's spend: the cost of its priced turns, and how many turns have no price. */
export type Spend = { costUsd: number; unpriced: number };

/** The closed rows of one arm that have no merged pull request, by the reason the merge count cannot show. */
export type Closers = { noPr: number; unresolved: number };

/** What the stop rule reads: the two arms, the Haiku rows closed in the window, when the window opened and the time now. */
export type StopRuleInput = { haiku: RowMeasures[]; other: RowMeasures[]; closedInWindow: number; started: number | null; now: number };

/** What the too-few verdict reads: the Haiku rows closed in the window, when the window opened and the time now. */
export type TooFewInput = { closedInWindow: number; started: number | null; now: number };

/** A fixture's closing pull request, as the report's tests build it. */
export type FixtureCloser = { number: number; repository?: object };

/** The fields a fixture row's stored events are built from. */
export type StoredOptions = { merged: boolean };
