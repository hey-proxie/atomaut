import type { TraceEvent } from "../store/event-types.ts";

/** One `gh api` call: its arguments, and the text it answers with. */
export type Gh = (commandArguments: string[]) => unknown;

/** A `gh` that counts the calls it makes. */
export type CountedGh = Gh & { calls: number; };

/** The kind of a GitHub record in the store: a row or pull request event GitHub saw. */
export type GithubKind = "filed" | "opened" | "claimed" | "released" | "labeled" | "unlabeled" | "ready_for_review" | "reviewed" | "head_moved" | "ci_run"
  | "added_to_merge_queue" | "removed_from_merge_queue" | "merged" | "closed";

/** The row or pull request a GitHub record belongs to: its number, and whether it is a pull request. */
export type Subject = { number: number; isPull: boolean; };

/** The inputs of reading GitHub's events for rows and pull requests: their numbers, the repository, and the `gh api` reader. */
export type GithubEventsInput = { rows: number[]; prs: number[]; repo: string; gh: Gh; };

/** The inputs of reading everything GitHub holds for one row or pull request. */
export type SubjectRead = { subject: Subject; repo: string; gh: Gh; };

/** The login of the account that did a thing. */
export type Login = { login?: string; };

/** What is read of a row's or a pull request's own record. `body` is the text that names the rows a pull request closes. */
export type IssueReply = { created_at?: string; closed_at: string | null; user: Login | null; draft?: boolean; body: string | null; };

/** One event of a timeline, with the fields of every kind that is read. */
export type TimelineEvent = {
  event?: string; id?: number; created_at?: string; submitted_at?: string; commit_id: string | null; sha?: string; state?: string; body: string | null;
  actor: Login | null; user: Login | null; label?: { name?: string }; committer?: { date?: string }; author?: { date?: string };
};

/** One check run of a head. */
export type CheckRun = { id?: number; name?: string; status?: string; conclusion: string | null; started_at?: string; completed_at: string | null; head_sha?: string; };

/** One page of the check runs of a head. */
export type CheckRunsReply = { check_runs?: unknown; };

/** The fields a store record is written with: its time, and the others of the event it carries. `draft` is whether a pull request was opened as one. */
export type RecordFields = Partial<TraceEvent> & { at: number; draft?: boolean; };

/** The inputs of making one store record from GitHub's view of a row or pull request. */
export type RecordInput = { subject: Subject; repo: string; kind: GithubKind; key: string; fields: RecordFields; };

/** The record one timeline event makes: its kind, the key that makes it this record, and its fields. */
export type MadeRecord = { kind: GithubKind; key: string; fields: RecordFields; };

/** The merge time of a pull request, which a timeline event may need: `null` when it has not merged. */
export type MergeContext = { mergedAt: number | null; };

/** The inputs of reading the records of one timeline: the row or pull request, its repository, and its timeline. */
export type TimelineInput = { subject: Subject; repo: string; timeline: TimelineEvent[]; };

/** The inputs of reading the check runs of one head of a pull request. */
export type CheckRunsInput = { subject: Subject; repo: string; checkRuns: CheckRun[]; };

/** The inputs of whether a pull request was opened as a draft: the pull request as it reads now, and its timeline. */
export type DraftInput = { pull: Partial<IssueReply>; timeline: TimelineEvent[]; };

/** Picks the list out of one page of a GitHub reply. */
export type PageItems = (reply: unknown) => unknown;

/** The fields of one fixture check run: its status, its conclusion, when it started and completed, and its head. */
export type RunFields = { status: string; conclusion: string | null; started: string; completed: string | null; sha?: string };

/** A fixture event that is kept by its pull request. */
export type PullEvent = { pr: number; };

/** A fixture event that is kept by its row. */
export type RowEvent = { row: number; };

/** A fixture event with its time and its id. */
export type TimedEvent = { at: number; id: string; };

/** A fixture event with its kind. */
export type KindedEvent = { kind: TraceEvent["kind"]; };

/** The options of a fixture read of an opened pull request or row: its check runs at each head, and its pull request's timeline. */
export type OpenedOptions = { runs?: Record<string, CheckRun[]>; pull?: TimelineEvent[]; draft?: boolean; };
