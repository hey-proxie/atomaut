/** One `gh api` call: its arguments, and the text it answers with. */
export type Gh = (commandArguments: string[]) => any;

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

/** The fields a store record is written with: its time, its actor, and any others it carries. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the store's JSON lines hold actor as null (no login) and as an absent key (a record written with no actor), and both stay in the type
export type RecordFields = { at: number; actor?: string | null; } & Record<string, any>;

/** The inputs of making one store record from GitHub's view of a row or pull request. */
export type RecordInput = { subject: Subject; repo: string; kind: GithubKind; key: string; fields: RecordFields; };

/** The record one timeline event makes: its kind, the key that makes it this record, and its fields. */
export type MadeRecord = { kind: GithubKind; key: string; fields: { at: number; } & Record<string, any>; };

/** The merge time of a pull request, which a timeline event may need: `null` when it has not merged. */
export type MergeContext = { mergedAt: number | null; };

/** The inputs of reading the records of one timeline: the row or pull request, its repository, and its timeline. */
export type TimelineInput = { subject: Subject; repo: string; timeline: any[]; };

/** The inputs of reading the check runs of one head of a pull request. */
export type CheckRunsInput = { subject: Subject; repo: string; checkRuns: any[]; };

/** The inputs of whether a pull request was opened as a draft: the pull request as it reads now, and its timeline. */
export type DraftInput = { pull: any; timeline: any[]; };

/** Picks the list out of one page of a GitHub reply. */
export type PageItems = (reply: any) => any;

/** The fields of one fixture check run: its status, its conclusion, when it started and completed, and its head. */
export type RunFields = { status: string; conclusion: string | null; started: string; completed: string | null; sha?: string };

/** A fixture event that is kept by its pull request. */
export type PullEvent = { pr: number; };

/** A fixture event that is kept by its row. */
export type RowEvent = { row: number; };

/** A fixture event with its time and its id. */
export type TimedEvent = { at: number; id: string; };

/** A fixture event with its kind. */
export type KindedEvent = { kind: any; };

/** The options of a fixture read of an opened pull request or row: its check runs at each head, and its pull request's timeline. */
export type OpenedOptions = { runs?: { "0fde4737ea065e2d794cfab07b39373e715fede4": { id: any; name: any; status: any; conclusion: any; started_at: any; completed_at: any; head_sha: string; }[]; "9999999999999999999999999999999999999999": { id: any; name: any; status: any; conclusion: any; started_at: any; completed_at: any; head_sha: string; }[]; }|undefined; pull?: ({ event: string; sha: string; committer: { date: string; }; author: { date: string; }; id?: undefined; created_at?: undefined; commit_id?: undefined; label?: undefined; actor?: undefined; submitted_at?: undefined; state?: undefined; user?: undefined; }|{ id: number; event: string; created_at: string; commit_id: null; label: { name: string; }; actor: { login: string; }; sha?: undefined; committer?: undefined; author?: undefined; submitted_at?: undefined; state?: undefined; user?: undefined; }|{ id: number; event: string; created_at: string; label: { name: string; }; actor: { login: string; }; sha?: undefined; committer?: undefined; author?: undefined; commit_id?: undefined; submitted_at?: undefined; state?: undefined; user?: undefined; }|{ id: number; event: string; submitted_at: string; commit_id: string; state: string; user: { login: string; }; sha?: undefined; committer?: undefined; author?: undefined; created_at?: undefined; label?: undefined; actor?: undefined; }|{ id: number; event: string; created_at: string; commit_id: string; actor: { login: string; }; sha?: undefined; committer?: undefined; author?: undefined; label?: undefined; submitted_at?: undefined; state?: undefined; user?: undefined; }|{ id: number; event: string; created_at: string; commit_id: null; actor: { login: string; }; sha?: undefined; committer?: undefined; author?: undefined; label?: undefined; submitted_at?: undefined; state?: undefined; user?: undefined; }|{ id: number; event: string; created_at: string; actor: { login: string; }; sha?: undefined; committer?: undefined; author?: undefined; commit_id?: undefined; label?: undefined; submitted_at?: undefined; state?: undefined; user?: undefined; })[]|undefined; }|undefined;
