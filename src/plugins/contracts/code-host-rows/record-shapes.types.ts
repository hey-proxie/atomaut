import type { Pool as PoolReading } from "../../../gh/api-pool.types.ts";
import type { ApiBudget, BlockerWriter, OpenItemsReader, PortEvent, TicketPort } from "../../../ticket-port/port.types.ts";

/**
 * The record shapes the row operations of the code host take and return: the `gh` executor, the helpers a host is built with, the adapter's options, and the reads' own types. Types only: `code-host-rows.ts` re-exports every one of them.
 */

/**
 * One `gh` command line in, its text out, throwing as the command fails. It is the caller's own executor, which carries the policy the caller keeps (a timeout, the tick's memo, a repository aim, the call census).
 */
export type RowsRun = (arguments_: string[]) => string;

/** The project's board, as the tracker block of its declaration names it. */
export type RowsTracker = Readonly<{ repo: string; board: Readonly<{ number: number; owner: string }> }>;

/**
 * What the plugin takes of core to build row mode's GitHub operations, since it imports core's types only (ADR 0001). It is asked when an operation needs it (`PluginDependencies.rows` is a function), in two
 * parts: what any row read needs (how GitHub's rate-limit answers are read, the claim label, the error a window read throws), and what needs the project's declaration (its vocabulary and board, how a
 * row's body is read for the waits it declares). A host with no project declaration builds a code host that is never asked for the second.
 */
export type RowsHelpers = RowsReadHelpers & RowsProjectHelpers;

/** The part of {@link RowsHelpers} that reads nothing of the project. */
export type RowsReadHelpers = Readonly<{
  claimLabel: string;
  pool: Readonly<{
    fromResponse(raw: string | null): PoolReading | null;
    rawResponse(arguments_: readonly string[], run: RowsRun): string | null;
    fromRateLimitField(data: any): ApiBudget | null;
  }>;
  /** The error `readRowsSince` throws when a window is longer than the pages it may read: core's callers test for it with `instanceof`. */
  WindowCutShort: new (message: string) => Error;
}>;

/** The part of {@link RowsHelpers} that reads the project's declaration. */
export type RowsProjectHelpers = Readonly<{
  labels: Readonly<{ claim: string; ready: string; backlog: string; outOfRelease: string; answerPrefix: string; lanePrefix: string }>;
  board: Readonly<{ number: number; owner: string }>;
  homeTracker(): RowsTracker;
  waits: Readonly<{ parse(body: string): readonly Readonly<{ text: string }>[]; notBeforeDate(body: string): string | null }>;
}>;

export type GithubAdapterOptions = {
  /** `gh`, as the gate runs it: one argument list in, stdout out, throwing on a refusal. */
  run: RowsRun;
  /** The repository the items are in, `owner/name`. */
  scope: string;
  /** The logins whose `priority:chairman` counts (decision 2): that rule lives in the adapter, not in a consumer. */
  chairmanLogins?: readonly string[];
  /** The board Status write. Defaults to the one call `row-claim.ts`'s `moveProjectStatus` makes; #490's cutover passes `moveProjectStatus` itself to keep its snapshot guard (#1275). */
  moveStatus?: (id: number, statusName: string) => void;
};

export type GithubTicketAdapter = TicketPort & OpenItemsReader & BlockerWriter & { publish(event: PortEvent): void };

/** What the merge guard's approval rule reads off a pull request. */
export type ApprovalFacts = {
  /** Commits of the PR itself: in `head` and not in `main`. */
  ownShas: string[];
  /** Latest opinion of each reviewer, approvals only, each with the commit it was submitted on. */
  approvals: { reviewer: string; commitId: string;
    /** Commits in `commitId...head` (parents included), or null when `commitId` is not an ancestor of the head. */
    sinceApproval: { sha: string; parents: string[]; }[] | null; }[];
};

/** One review as the approval rule reads it. */
export type ApprovalReview = { reviewer: string; state: string; commitId: string; submittedAt: string; };

/** A comment of a tracker row as the key-bearing reads return it. */
export type KeyedComment = { id: number; body: string };

/** A review as GitHub's REST list returns it: `submitted_at`, not `submittedAt`, and left out of a review that is not submitted yet. */
export type RestReview = { state?: string; submitted_at?: string };

/** The pull request's node id, whether it has merged, whether auto-merge is requested, and whether it sits in the merge queue. */
export type DisarmSeat = { id: string; merged: boolean; armed: boolean; queued: boolean };

/** A check run or a job as the REST bodies carry it: only what is read. */
export type CiJob = { name: string; conclusion: string | null; details_url?: string };

/** The workflow run behind a red check of a change's head, and that check's own conclusion. */
export type RedRun = { runId: number; conclusion: string | null };

/** The comment fields a reader of stops needs, as GitHub returns them. */
export type CommentRead = { body: string; created_at: string; issue_url: string };

/** An open incident issue as the consumer reads it: its number, title, creation time as ISO, and its body, which names the incident's kind. */
export type OpenIncidentRead = { number: number; title: string; createdAt: string; body: string; };

/** A closed incident issue as the consumer reads it: its number and its body, which carries the line the consumer finds it by. */
export type ClosedIncidentRead = { number: number; body: string; };

/** An open pull request as the prune's hold reads it: its number, its URL, its head branch, and the names of its labels. */
export type OpenPullHead = { number: number, url: string, headRefName: string, labels: string[] };

/** `read: false` carries the reason: a failed read is never an empty list, because "could not read" is not "nothing is open". */
export type OpenPullHeads = { read: true, pulls: OpenPullHead[] } | { read: false, reason: string };

/** An open pull request as the consumer reads it: its number in its repository, and its body, which names the rows it closes. */
export type OpenPullRead = { number: number; body: string; };

/** One merge-queue entry. `headSha` is the group's head commit and `pull`/`pullId` the pull request: each `null` where GitHub gave none (a deleted pull request, a group not yet built). */
export type QueueEntry = { state: string; enqueuedAt: string; position: number; headSha: string | null; pull: number | null; pullId: string | null };

/** Runs the tracker's CLI with these arguments and returns its stdout. The caller supplies the spawn. */
export type ReadGh = (arguments_: string[]) => string;

/** The facts the merge guard needs about a PR that closes a Tests-first row, every list of repository-relative paths. */
export type TestsFirstFacts = {
  /** The test files the closed rows name. */
  paths: string[];
  /** Files the PR's FIRST commit touches. */
  firstCommitFiles: string[];
  /** Files that differ between the first commit and the head. */
  changedSinceFirst: string[];
  /** Reviewers, other than the author, who approved with the line AND read what will merge. */
  approvedBy: string[];
};

export type LabelledRead = {
  label: string;
  state: "OPEN" | "CLOSED";
  /** The GraphQL selection of each issue node, e.g. `number body`. */
  select: string;
  run: RowsRun;
  /** `owner/name`; absent reads the repository the working directory belongs to (`gh` fills `{owner}` and `{repo}`). */
  repo?: string;
  /** At most this many NEWEST rows, and no refusal when there are more; absent reads them all and refuses a population it cannot hold. */
  newest?: number;
  log?: (line: string) => void;
};

export type ClaimedRow = { number: number; body: string; labels: { name: string; }[]; blockedBy: { nodes: { number: number; }[]; }; };

export type SinceRead = {
  kind: "issues" | "pullRequests";
  states: readonly ("OPEN" | "CLOSED" | "MERGED")[];
  /** Only the rows carrying this label (`labels:[$label]`), which is how a by-label list is asked of an asynchronous `run` (`messaging/watch.ts`). */
  label?: string;
  /** The field the connection is ordered by, newest first, and the one `since` is compared with. */
  orderBy: "CREATED_AT" | "UPDATED_AT";
  /** `owner/name`. */
  repo: string;
  /** The GraphQL selection of each node, e.g. `number mergedAt`. The order field is added to it. */
  select: string;
  /** Keep the rows whose order field is at or after this time (ISO date or date-time) and refuse a window of more than the default pages. */
  since?: string;
  /** Or: at most this many NEWEST rows, and no refusal when there are more (`gh ... --limit N`'s own meaning). One of `since` and `newest` is required. */
  newest?: number;
  /** Pages beyond the default, for a window the caller has measured to be long (a ledger of a month of merges). */
  maxPages?: number;
};

export type Page = { nodes: any[]; hasNextPage: boolean; endCursor: string | null; };

/** A request about one pull request or row of `repo`. `run` is the caller's own executor while the caller has not moved, or absent: the code host runs `gh` itself. */
export type At<Request> = Request & { run?: RowsRun };

/** A pull request node as the armed rule reads it: merged, auto-merge requested, or sitting in the merge queue. */
export type ArmedNode = { merged?: boolean; autoMergeRequest?: unknown; mergeQueueEntry?: unknown } | null;

/** An open pull request as the sweep reads it: what the armed rule decides on, and whether it is a draft. */
export type OpenPullNode = { number: number | string; isDraft?: boolean } & NonNullable<ArmedNode>;

/** Whether a pull request was ejected from the merge queue for a failed queue run with its head unmoved since, and when. */
export type QueueEjection = { ejected: boolean; removedAt: string | null; holdEvents?: HoldEvents };

/** One event of a pull request's timeline that a person's hold is read from (HEY-305), as the code host names it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's timeline event answer: actor is null for a deleted account, and actor and commit are left out on the event types whose GraphQL fragment does not select them (plugins/github/pulls/pull-snapshot.ts:48-52, read by pull-record.ts:182)
export type HoldEvent = Readonly<{ __typename: string; createdAt?: string; reason?: string; actor?: { login?: string } | null; state?: string; commit?: { oid?: string } | null }>;

/** The head of a pull request and the events its person's hold is read from, oldest first. Absent from a code host that reads none. */
export type HoldEvents = Readonly<{ head: string; events: readonly HoldEvent[] }>;

/** What `arm-pr` reads of a pull request before it arms it. */
export type ArmingPullRead = { labels: string[]; body: string | null; state: string | null; author: string | null };

/** A pull request's seat in the merge queue. */
export type QueueSeat = { id: string; headRefOid: string; mergeStateStatus: string; mergeQueueEntry: { position: number; state: string } | null };

/** What the sweep reads of one candidate pull request. */
export type SweepFacts = { labels: string[]; author: string; prBody: string; head: string; checkRunCount: number };

/** A check run as the merge guard reads it. */
export type GuardCheckRun = { id: number; name: string; status: string; conclusion: string | null; completedAt: string | null };

/** A row a pull request would close, with its labels. */
export type ClosingIssue = { number: number; repo?: string; title?: string; labels: string[] };

/** A recent pull request with its body and the rows GitHub resolves it as closing. */
export type RecentClosesPull = { number: number; body: string; resolved: number[] };

/** A pull request as the merge guard's readiness check reads it. `state` is GitHub's own word for it. */
export type GuardPullRead = {
  pr: { number: number; state: string; baseRefName: string; headRefOid: string; headRefName: string };
  /** `null` when the answer carries no list of labels. */
  prLabels: string[] | null;
  body: string;
  author: string | null;
};

/** A pull request's state and when it merged and closed. */
export type OutcomeRead = { state: string; mergedAt: string | null; closedAt: string | null };

/** The open pull request of a branch. `reviewDecision` is `null` when the answer carries no such field. */
export type BranchPull = { number: number; armed: boolean; headRefOid: string; reviewDecision: string | null };

/** An open pull request as the merge queue's dispatcher reads readiness off it. */
export type QueuePull = {
  number: number; title?: string; headRefName: string; mergeable: string; mergeStateStatus: string; isDraft: boolean;
  statusCheckRollup: { conclusion?: string; name?: string }[] | null;
};

/** The seams of the arm: the sleep between reads of a pull request that may have settled, how many reads, how far apart, and where a read that failed is said. */
export type ArmMergeSeams = { sleep?: (ms: number) => unknown; attempts?: number; intervalMs?: number; error?: (line: string) => void };

/** The gate's executor: one `gh` command line in, stdout out, throwing as the command fails, and aimed at `repo` (`GH_REPO`) when it names one. */
export type AimedRun = (arguments_: string[], repository?: string) => string;

/** What the gate's `gh` is made with: the bound on a call, and whether its stderr is CAPTURED on the error (a read whose refusal is an answer the caller handles) and not let through to the process's own. */
export type GateRunOptions = { timeoutMs: number; capture: boolean };

/** One call of a batch: its arguments and the repository it is aimed at (`undefined` is the executor's own). */
export type BatchCall = { args: string[]; repo: string | undefined };

/** One call's answer in a batch: its output, or the refusal as `execFileSync` would have thrown it (`code: "ETIMEDOUT"` for a call cut at its bound). */
export type BatchAnswer = { stdout: string } | { failed: true; stdout: string; stderr: string; status: number | null; code?: string };

/** What the gate reads to know which checks can block a merge on `main`: the contexts, or `null` and the report of why no source gave any. */
export type RequiredContexts = { contexts: string[]; diagnosis?: undefined } | { contexts: null; diagnosis: string };

/** An Actions job as the gate reads whether it ever got a runner: its conclusion, the runner it ran on and how many steps it ran. */
export type ActionsJob = { conclusion: string | null; runner_name: string; steps: number };

/** A closed row or pull request that carries an answer label, in the shape `gh` gave (`labels` an array). */
export type ClosedLabelledRow = { number: number; title: string; state: string; isDraft?: boolean; labels: { name: string }[] };
