import type { ActionsJob } from "../../contracts/code-host-rows.ts";

/** One event of a row's history. */
export type FakeRowEvent = { event: "labeled" | "unlabeled"; label: string; actor: string | null; at: string };

/** A job of a workflow run as the gate reads it. */
export type FakeJob = ActionsJob;

/** What the gate reads of the world beyond its rows and pull requests. */
export type FakeGate = {
  /** The labels applied to and taken off each row, oldest first; an `Error` is a refused read of that row's history. */
  events: Map<number, FakeRowEvent[] | Error>;
  /** Rows whose comments cannot be read (a refused read of just that row). */
  commentsRefused: Set<number>;
  /** The pull requests each row's timeline cross-references. */
  crossReferences: Map<number, { number: number; headRefName: string; title: string }[]>;
  /** The tags that exist. */
  tags: Set<string>;
  /** The tracker's issue events and its closed pull requests, newest first, as the milestone clock reads them; an `Error` is a refused read. */
  issueEvents: any[] | Error;
  closedPulls: any[] | Error;
  /** The closed pull requests of a repository, where a test gives each its own (a repository with none here answers `closedPulls`). */
  closedPullsByRepo?: Map<string, any[] | Error>;
  /** `main`'s tip commit, or null when the answer is not JSON. */
  mainTip: { sha: string; date: string } | null;
  /** The diff `base...head` compares, by `<base>...<head>`; an absent one is refused. */
  diffs: Map<string, string | Error>;
  /** The check runs of a commit with their summaries, by commit. */
  checkSummaries: Map<string, { id: number; name: string; summary: unknown }[] | Error>;
  /** The names of the check runs that failed at a commit, by commit. */
  failingChecks: Map<string, string[] | Error>;
  /** The newest merge-group runs, the jobs of each by run id, and the Actions jobs by job id. */
  mergeGroupRuns: { id: number; head_branch: string; conclusion: string | null; created_at: string }[] | Error;
  mergeGroupJobs: Map<number, FakeJob[] | Error>;
  actionsJobs: Map<string, FakeJob | Error>;
  /** The contexts rulesets require of `main`, or null when no source gives any. */
  requiredChecks: string[] | null;
  /** The answer-label list that is not a list, and the kinds of closed-rows read whose answer is not whole: the code host answers `null` for them, never an empty answer. */
  labelListNotAList: boolean;
  closedRowsNotWhole: Set<"issues" | "pullRequests">;
  /** The closed-rows read hands back every closed row, whether it carries the label or not (GitHub's own filter switched off), so a caller's LOCAL filter is tested apart from the server's. */
  closedRowsUnfiltered: boolean;
  /** The nodes of the recently-closed connection exactly as a test wants them answered (unsorted, a field missing, unreadable), `null` for an answer that carries none, or an `Error` for a refused read. Absent: derived from the closed rows. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a test sets null for a connection that answers none (#5050), and `emptyGate` leaves it out so that the closed rows are used.
  recentlyClosed?: readonly object[] | null | Error;
};

/** A read of the world the gate makes, which may be recorded before it is made. */
export type WorldRead<T> = () => T;

/** The history of one row's label that a test seeds: who applied the label, oldest first. */
export type LabelHistorySeed = { number: number; label: string; actors: string | Error; endingAt?: number };

/** The kind of closed rows a read asks for, and the labels a row must carry to be listed. */
export type ClosedRowsQuery = { names: string[]; kind: "issues" | "pullRequests" };
