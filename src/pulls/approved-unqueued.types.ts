import type { keyedCommentsOf } from "../ticket-port/approved-unqueued-reads.ts";
import type { Reason } from "./approved-unqueued-program/reading.ts";
import type { isBrokenRed } from "./pr-state/red-pr.ts";

/** A function that runs one `gh` command: the arguments in, the output out, and a refusal thrown. */
export type Run = (arguments_: string[]) => string;

/** One approved pull request as the tick's list reads it (`gh pr list --json`), with `repo` stamped on it. Only the fields named here are read. */
export type OpenPr = {
  repo: string; number: number; title?: string; isDraft?: boolean; reviewDecision: string | null;
  labels?: (string | { name?: string })[]; reviews?: ReviewRead[];
} & Parameters<typeof isBrokenRed>[0];

/** One review of a pull request, as the list or the REST read carries it. */
export type ReviewRead = { state?: string; submittedAt?: string; submitted_at?: string };

/** One listed pull request: approved, past the threshold, and not queued, with why and for how long it has waited. */
export type Unqueued = { repo: string; number: number; title: string; reason: Reason; holders: string[]; approvedAt: number; waitingMinutes: number };

/** An approved pull request that could not be read, so it is named and not counted. */
export type Unread = { repo: string; number: number; why: string };

/** One repository's p90 of approval-to-queue: the value, how many were measured, and whether it is over the target. */
export type RepositoryP90 = { repo: string; measured: number; of: number; p90Minutes: number | null; overTarget: boolean | null; why?: string };

/** One day's reading: the listed pull requests, the unread ones, and each repository's p90. */
export type Reading = { day: string; listed: Unqueued[]; unread: Unread[]; p90: RepositoryP90[] };

/** A merged pull request as the daily read returns it. */
export type MergedPr = { number: number; mergedAt: string | null; reviews?: ReviewRead[]; queuedAt?: (string | null)[] };

/** What one day's post came to: a comment created or edited, or why nothing was posted, with the incidents filed. */
export type PostResult =
  | { posted: true; how: "created" | "edited"; day: string; count: number | "unread"; incidents: number }
  | { posted: false; why: "already-posted" | "unchanged" | "unread"; day: string; incidents: number; detail?: string };

/** A pull request named by its repository and number. */
export type PullRef = { repo: string; number: number };

/** The arguments of the day's post: the open list, the repositories, the home repository, the clock, the run seam, the ledger file, and whether to refresh. */
export type PostApprovedUnqueuedInput = { prs: OpenPr[] | null; repos: string[]; repo: string; now: number; run: Run; logPath: string; refresh?: boolean };

/** One keyed comment of the reading row, as the row read returns it. */
export type KeyedComment = ReturnType<typeof keyedCommentsOf>[number];

/** The arguments that count a row's days: its keyed comments, the day, the repository, and the run seam. */
export type CountsOfRowInput = { keyed: ReturnType<typeof keyedCommentsOf>; day: string; repo: string; run: Run };

/** The arguments that file a day's incidents: the ledger file, the day, its counts, the repository, and the clock. */
export type RecordIncidentsInput = { logPath: string; day: string; counts: ReadonlyMap<string, number | null>; repo: string; now: number };

/** The arguments that post a day's reading: the reading, the day's own comment if there is one, the counts, and the seams. */
export type PostReadingInput = { reading: Reading; today: KeyedComment | undefined; counts: Map<string, number | null>; repo: string; run: Run; logPath: string; now: number };

/** The arguments that write a day's comment: the reading, its text, the day's own comment if there is one, and the seams. */
export type WriteRowCommentInput = { reading: Reading; text: string; today: KeyedComment | undefined; incidents: number; repo: string; run: Run };

/** The arguments that end the budget-refused day: the keyed comments, the day before, the repository, the seam, and the counts to stamp. */
export type EndBudgetRefusedDayInput = { keyed: ReturnType<typeof keyedCommentsOf>; yesterday: string; repo: string; run: Run; counts: Map<string, number | null> };

/** The open pull requests and the settings one reading is made from. */
export type ReadingInput = { prs: OpenPr[]; repos: string[]; now: number; run: Run };

/** One candidate of a reading, with the lists it is added to. */
export type ReadOnePr = Readonly<{ pr: OpenPr; now: number; run: Run; listed: Unqueued[]; unread: Unread[]; }>;

/** The open pull request whose arming is read, and the seam that runs the read. */
export type ArmedReadInput = { pr: OpenPr; run: Run };

/** The optional end of an approval walk: the time in milliseconds after which a review is not read. */
export type ApprovedSinceOptions = { until?: number };

/** The repository whose merged pull requests are read, and the seam that runs the read. */
export type MergedNodesInput = { repo: string; run: Run };

/** The approved pull request a listing is made for, when it was approved, whether it is armed, and the time it is read at. */
export type ListingInput = { pr: OpenPr; approvedAt: number; armed: boolean; now: number };

/** The day and count of a comment's first line; the count is `null` for `unread`. */
export type ParsedKey = { day: string; count: number | null };

/** The day, its counts and the repository that an incident is cited from. */
export type IncidentInput = { day: string; counts: ReadonlyMap<string, number | null>; repo: string };

/** The options a listing takes: whether the pull request is armed already. */
export type ListOptions = { armed?: boolean };

/** A merged pull request as a test describes it: when it was approved, queued and merged, in minutes before the clock. */
export type MergedFixture = { approvedMin?: number; queuedMin: number | null; mergedMin?: number };

/** An open pull request as one repository's list answers it, before the repository is named on it. */
export type ListedPr = Omit<OpenPr, "repo">;

/** The fields of a `PostResult` a test reads without first telling which way the post went. */
export type PostSeen = { how?: string; why?: string; count?: number | "unread" };
