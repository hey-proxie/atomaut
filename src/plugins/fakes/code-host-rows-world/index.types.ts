/**
 * The shapes the fake code host holds its rows, pull requests and world in: what a test seeds and reads, and what each group of operations keeps beside them.
 */
import type { Pool } from "../../../gh/api-pool.ts";
import type { ApiBudget } from "../../../ticket-port/port.types.ts";
import type { WorkflowRun } from "../../contracts/code-host-rows/answer-shapes.types.ts";
import type { ClosingIssue, GuardCheckRun, HoldEvent, QueueEntry, QueuePull } from "../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeCi } from "../checks/code-host-ci.types.ts";
import type { FakeGate } from "../checks/code-host-gate.types.ts";
import type { FakeRules } from "../checks/code-host-rules.types.ts";
import type { FakeTail } from "../checks/code-host-tail.types.ts";
import type { FakeReports } from "../reports/code-host-reports.types.ts";
import type { FakeFiling } from "../repository/code-host-filing.types.ts";
import type { FakeMisc } from "../repository/code-host-misc.types.ts";
import type { FakeWake } from "../repository/code-host-wake.types.ts";
import type { FakeClaim } from "../rows/code-host-claim.types.ts";

/** A row (an issue) as the fake holds it. */
export type FakeRow = {
  number: number; title: string; body: string; state: "OPEN" | "CLOSED"; labels: string[]; createdAt: string; closedAt: string | null;
  comments: { id: number; body: string; createdAt: string; /** The login that wrote it, where a test needs one (the gate tells the chairman's comment from another's). */ author?: string; /** GitHub's word for what the commenter is to the repository (`OWNER`, `MEMBER`, `NONE`), where a test needs one (the chairman's answers trust an owner's). */ association?: string }[]; blockedBy: number[]; onBoard: boolean; boardStatus: string | null;
  /** Set when the blocked-by edges cannot be read whole (a page was cut): the code host answers `null` for the blockers, never an empty list. */
  blockedByUnread?: boolean;
  /** When it was last updated; absent is when it was created. */
  updatedAt?: string;
  /** The milestone it carries, as the board's issue listing reads it; and the login that filed it (the truth audit reads who opened what). */
  milestone?: { number: number; title: string; description: string | null; dueOn: string | null };
  openedBy?: string;
};

/**
 * A pull request as row mode reads it: its number, body, branch, labels, draft state, whether auto-merge is requested, and whether it has merged. The fields after `comments` are what arming and the merge
 * guard read (A11-160, step 5), and each is optional with the default a plain open pull request against `main` has: no author, an unknown head, nothing running, not in a fork, no decision.
 */
export type FakeRowPull = {
  number: number; body: string; headRefName: string; labels: string[]; isDraft: boolean; armed: boolean; merged: boolean; mergedAt: string | null; createdAt: string; comments: string[];
  title?: string; author?: string; baseRefName?: string; headRefOid?: string; mergeStateStatus?: string; mergeable?: string; isCrossRepository?: boolean; reviewDecision?: string;
  /** Set when the pull request was closed without merging. */
  closedAt?: string;
  /** When it was last updated (a comment after a merge moves it); absent is when it merged, was closed, or was created. */
  updatedAt?: string;
  /** The check runs of the head commit, as the merge guard reads them; the sweep counts them. */
  checkRuns?: GuardCheckRun[];
  /** The checks as the merge queue's dispatcher reads them off the pull request. */
  rollup?: QueuePull["statusCheckRollup"];
  /** When the merge queue ejected it for failed checks with its head unmoved since; absent when it was not ejected. */
  ejectedAt?: string;
  /** The events its person's hold is read from (HEY-305); absent: the queue's history carries none. */
  holdEvents?: HoldEvent[];
  /** Set when the queue's history of the pull request cannot be read: the code host answers `null`, which is never 'not ejected'. */
  ejectionUnread?: boolean;
  /** The rows GitHub resolves it as closing. */
  closes?: ClosingIssue[];
  /** How many commits of `main` its head does not contain. */
  behindBy?: number;
  /** The reason arming it is refused (the error `gh` prints), and whether an arm that is not refused takes (default: it does). */
  armRefusal?: string;
  armTakes?: boolean;
  /** The files it changes past the listing's first hundred, and the shas of its commits, oldest first (the gate pages the first and compares the second). */
  files?: string[];
  commits?: string[];
  /** The sha it merged at, as a window read of merged pull requests selects it (`mergeCommit{oid}`). */
  mergeCommit?: string;
  /** The reviews it has (`state`, and when it was `submittedAt`) and when it entered the merge queue: what the approved-unqueued reading measures (`code-host-approved-unqueued.ts`). */
  reviews?: { state: string; submittedAt: string }[];
  queuedAt?: string[];
};

/** What a test seeds and reads: the rows and pull requests of the tracker's repository, the merge queue, and what the operations did. */
export type FakeRowsWorld = {
  repo: string;
  rows: Map<number, FakeRow>;
  pulls: Map<number, FakeRowPull>;
  /**
   * The merge queue: its entries (or the error reading them throws), the workflow runs of each group by head commit (or the error reading them throws), why a dequeue is refused, the pull requests
   * a dequeue was asked for so far (a refused one too), and a hook called as a dequeue is made, before it is refused or recorded.
   */
  queue: { entries: readonly QueueEntry[] | Error; runs: Map<string, number | Error>; dequeueRefusal: string | null; dequeued: string[]; onDequeue: (() => void) | null };
  /** The labels `ensureTriageLabel` created, and the comments posted on rows and pull requests by number, in order. */
  labelsCreated: string[];
  /** The calls made, by operation name and the first thing they were about. */
  calls: string[];
  /** The request budget the tracker tells every read of the open items, or null when it tells none. */
  budget: ApiBudget | null;
  /** The error an operation throws when it is called, by its name: a test refuses a read or a write by naming it (arming and the merge guard, step 5). */
  failures: Map<string, Error>;
  /** Rows of other repositories, by `owner/name#number`: a pull request may close a row where it lives. */
  foreignRows: Map<string, FakeRow>;
  /** The trunk workflow's runs on `main`, newest first, as `redStreak` reads them. */
  trunkRuns: WorkflowRun[];
  /** The CI facts the cross-repo-red verdict reads: check runs of a head, runs of a workflow, jobs and failed logs of a run, and the state of a row (`code-host-ci.ts`). */
  ci: FakeCi;
  /** The contexts branch protection requires of `main`, or null when the answer carries none; and when `main`'s tip was committed. */
  requiredContexts: string[] | null;
  mainTip: string | null;
  /** The GraphQL pool as a refused read names it, or null. */
  pool: Pool | null;
  /** What comparing a branch with `main` answers, by branch (or the error), and the branches that were deleted. */
  compare: Map<string, Error | { ahead_by?: number; commits?: { sha: string; commit?: { message?: string } }[] }>;
  deletedBranches: string[];
  /** Why a jump to the front of the merge queue is refused, or null. */
  jumpRefusal: string | null;
  /** The reason the open pull requests cannot be listed (`readOpenPullHeads` then answers `read: false` with it, never an empty list), or absent when they can. */
  unreadOpenPulls?: string;
  /** What the work gate reads beyond rows and pull requests: a row's label history, the tracker's events, checks, runs and diffs (`code-host-gate.ts`). */
  gate: FakeGate;
  /** What wake, the claim and the filing of rows read beyond that (A11-160, step 7): `code-host-wake.ts`, `code-host-claim.ts`, `code-host-filing.ts`. */
  wake: FakeWake;
  claim: FakeClaim;
  filing: FakeFiling;
  rules: FakeRules;
  misc: FakeMisc;
  /** What the board, the health and retro readings, the DORA reader, the trace and the chairman's watch read beyond that (A11-160, step 8): `code-host-reports.ts`. */
  reports: FakeReports;
  /** What the last callers of `src/` read beyond that (A11-160, step 9): `code-host-tail.ts`, one file per section. */
  tail: FakeTail;
  /** The next number a created row gets, and the next id a comment gets: a test sets them to start where it wants. */
  nextNumber: number;
  nextCommentId: number;
  /** Hand out `nextNumber` and `nextCommentId`, each moving its counter on: how an operation numbers the row or comment it creates. */
  takeNumber: () => number;
  takeCommentId: () => number;
  /** Puts `entry` at the front of the merge queue, each entry already in it one place further back. THROWS the queue's error when it cannot be read. */
  queueAtFront: (entry: QueueEntry) => void;
  /** The clock rows are created and comments made at. */
  now: () => number;
};
