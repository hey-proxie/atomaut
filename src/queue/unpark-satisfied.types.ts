import type { Deferral } from "../unpark-satisfied/budget-deferral.types.ts";
import type { WaitFacts } from "../holds/wait-condition.ts";
import type { WaitItem } from "../holds/wait-condition.types.ts";
import type { CanaryState } from "../org-health/fleet-build-readings.ts";
import type { GitTextRunner } from "./index.types.ts";

/**
 * A condition the row declared and its time of becoming true, epoch ms; `null` when nothing dated it (a release fact carries no date of its own).
 */
export type Condition = { text: string, since: number | null };

/** The verdict on a parked row: satisfied with its conditions, untouched with the reason, or unread with the reason. */
export type Satisfaction = { verdict: "satisfied", conditions: Condition[] } | { verdict: "untouched", reason: string } | { verdict: "unread", reason: string };

/** A row as re-read just before a transition: its labels, and its state. */
export type FreshRow = { labels: string[], state: string };

/** The GitHub reads and writes an un-park makes, injected so the logic can be tested without GitHub. */
export type UnparkIo = { readLabels: (number: number) => FreshRow, setLabels: (number: number, labels: string[]) => void, promote: (number: number) => PromotionResult, mergedClosers: (number: number) => MergedCloser[], closedAt: ClosedAtReader, comment: (number: number, body: string) => void };

/** The close time of an issue by its number, epoch ms, or null when it is not dated. */
export type ClosedAtReader = (number: number) => number | null;

/** A pull request that merged and names a row: its number, and when it merged. */
export type MergedCloser = { number: number, mergedAt: string };

/** The outcome of promoting a row through `row-file --promote`: promoted, or refused with the reason. */
export type PromotionResult = { ok: true } | { ok: false, refusal: string };

/** A row that was un-parked: its number, the label it went to, and why it was routed when it was. */
export type Unparked = { number: number, to: string, why: string | null };

/** A row held for budget: its number, the message, and the time it is held until, epoch ms. */
export type DeferredRow = { number: number, message: string, until: number };

/** A row that could not be un-parked: its number and the error message. */
export type FailedRow = { number: number, message: string };

/** What an un-park pass did: the rows un-parked, the rows unread, the errors, and the rows deferred for budget when there were any. */
export type UnparkResult = { unparked: Unparked[], unread: { number: number, reason: string }[], errors: FailedRow[], deferred?: DeferredRow[] };

/** Where the tick's worktree is, or the refusal that says why there is none. */
export type TickWorktree = { dir: string } | { refusal: string };

/** Runs git in a directory, and returns its exit status and output. */
export type GitExec = (commandArguments: string[], cwd: string) => { status: number | null, output: string };

/** The inputs of the wait read the un-park wraps: the pull requests read, the open rows read, and the clock. */
export type WaitsInput = { prsRead: any[] | null; openRowsRead: any[] | null; now: number; };

/** The wait read the un-park wraps, which returns the tick's facts or null. */
export type WaitsReader<T> = (input: WaitsInput) => T | null;

/** The seams of the un-park wrapper: the gh runner, the log, the GitHub reads and writes, and the deferrals. */
export type UnparkingOptions = { run: GitTextRunner; log?: (line: string) => void; io?: UnparkIo; defer?: Deferral; };

/** The facts the wait read returns, which the un-park reads. */
export type FactsCarrier = { facts: WaitFacts };

/** The seams of the real-world GitHub reads and writes. */
export type GithubIoOptions = { worktree?: () => TickWorktree; repo?: string; };

/** The inputs of reading a row's close time through the gh runner. */
export type ClosedDateInput = { repo: string; number: number; run: GitTextRunner; };

/** The seams of finding the tick's worktree: git, the existence check, and the directory the code runs from. */
export type TickWorktreeOptions = { git?: GitExec; exists?: (path: string) => boolean; codeDir?: string; };

/** The inputs of making or reusing the tick's worktree. */
export type TickWorktreeSetup = { git: GitExec; checkout: string; dir: string; head: string; };

/** Gives the tree a promotion runs from. */
export type TickWorktreeReader = () => TickWorktree;

/** A message from the log, one line at a time. */
export type LogLine = (line: string) => void;

/** The inputs of an un-park pass: the open rows (each un-parked one is updated in place), the facts, and the clock. */
export type UnparkInput = { rows: any[]; facts: WaitFacts; now: number; };

/** The inputs of the un-park of one row: the row, the facts, the clock, the GitHub reads and writes, and the deferrals. */
export type OneRowInput = { row: ParkedRowShape; facts: WaitFacts; now: number; io: UnparkIo; defer: Deferral | undefined; };

/** A parked row as the un-park reads it: at least its number, and its body and labels. */
export type ParkedRowShape = { number: number | string; body?: string | null; labels?: unknown; blockedBy?: unknown; };

/** The inputs of one row's transition: the row, the conditions that are true, the clock, and the deferrals. */
export type UnparkRowInput = { row: any; conditions: Condition[]; number: number; io: UnparkIo; now: number; defer: Deferral | undefined; };

/** What one row's un-park produced: the un-park, the labels it now carries, or its deferral or failure. */
export type RowOutcome = { unparked?: Unparked; labels?: string[] | { name: string; }[]; deferred?: DeferredRow; failed?: FailedRow; };

/** The inputs of recording a failed transition: the error it threw, the row's number, the clock, and the deferrals. */
export type UnparkFailureInput = { error: unknown; number: number; now: number; defer: Deferral | undefined; };

/** The options of a satisfaction read: the clock, and the close time of an issue by its number. */
export type SatisfactionOptions = { now: number; closedAt?: ClosedAtReader; };

/** The inputs of the declared-condition verdict. */
export type DeclaredVerdictInput = { row: ParkedRowShape; item: WaitItem; facts: WaitFacts; now: number; closedAt: ClosedAtReader; };

/** The inputs of one transition: the row, the conditions that are true, the GitHub reads and writes, and the clock. */
export type TransitionInput = { row: any; conditions: Condition[]; io: UnparkIo; now: number; };

/** The result of one transition: what was done, and the labels the row now carries. */
export type TransitionOutcome = { unparked: Unparked; labels: string[]; };

/** The inputs of landing a row's labels after its checks: the GitHub reads and writes, its number, the labels it keeps, and why it is not ready. */
export type LandedInput = { io: UnparkIo; number: number; kept: string[]; why: string | null; };

/** Where a row landed: why it is not ready (null when it is), and the labels it now carries. */
export type LandedLabels = { why: string | null; after: string[]; };

/** A label list in the shape the tick read it: names, or `{ name }` objects. */
export type LabelShape = string[] | { name: string; }[];

/** The inputs of the comment a transition writes. */
export type CommentInput = { to: string; conditions: Condition[]; why: string | null; now: number; };

/** A declared repository of an other tracker, and its open rows, or null when they were not read. */
export type RepositoryRows = { repo: string; rows: any[] | null; };

/** The inputs of the un-park for the other declared trackers. */
export type OtherTrackersInput = {
  state: CanaryState; scopes: RepositoryRows[]; facts: WaitFacts | null; now: number; run: GitTextRunner; log: LogLine; deferralOf?: (repository: string) => Deferral;
};

/** The inputs of the un-park of one other tracker's rows. */
export type UnparkScopeInput = {
  repo: string; rows: ParkedRowShape[] | null; facts: WaitFacts | null; now: number; run: GitTextRunner; log: LogLine; deferralOf: (repository: string) => Deferral;
};

/** An other tracker's scope, as the wait read sees it: its tracker, and its open rows. */
export type OtherTrackerScope = { scope: { tracker: unknown; }; read: { openRows: any[] | null; }; };

/** The inputs of routing a row that cannot be promoted: as an un-park, with the reason it stays in backlog. */
export type RoutedInput = LandedInput & { why: string; };

/** The options of a pull request fixture: whether it merged, and when it closed when it did not. */
export type PullFixtureOptions = { merged: boolean; closedAt?: string | null; };

/** A deferral kept in memory: the seam the un-park takes, with the times each row is held until. */
export type MemoryDeferral = Deferral & { held: Map<number, number>; };

/** A merged pull request that closes a row, as the in-memory GitHub holds it. */
export type MergedFixture = { number: number; mergedAt: string; };

/** The fixture of the in-memory GitHub: each row's labels, the merged pull requests, the refusals, and the calls that fail. */
export type WorldFixture = {
  rows: Record<number, string[]>; merged?: Record<number, MergedFixture>; refuse?: Record<number, string>; fail?: Record<string, number[]>;
};
