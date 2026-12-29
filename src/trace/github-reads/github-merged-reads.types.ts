import type { ProjectDeclaration } from "../../project/project-config.types.ts";
import type { PullRequest } from "../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../store.ts";
import type { budgetedGh } from "./github-budget.ts";
import type { Gh } from "./github-events.types.ts";

/** What a run may take as read of GitHub's reading of a subject: `unchanged(path)` is true when the run got a 304 for it, `forget(path)` drops its validator. */
export type KeptValidators = { unchanged: (path: string) => boolean; forget: (path: string) => void; };

/** A row, or a pull request of the primary repository (`repo` null) or of a keyed one (its short name). */
export type Named = { number: number; isPull: boolean; repo: string | null; };

/** The subject and the row repository a path is made from. */
export type NamedPath = { subject: Named; rowRepo: string; };

/** The answer already in hand for one read, and the reader that makes every other read. */
export type ReplayOptions = { path: string; reply: unknown; gh: Gh; };

/** The inputs of reading when the packages' moves closed: the rows' repository, the code the packages are declared in, and the reader. */
export type MovesInput = { rowRepo: string; code: readonly { repo: string }[]; gh: Gh; };

/** The inputs of reading the tracker of each merged row: the rows, their repository, the project's declaration, and the reader. */
export type TrackersInput = { rows: number[]; rowRepo: string; declaration: ProjectDeclaration; gh: Gh; };

/** A merge window: the earliest and the latest merge time, in milliseconds. */
export type MergeWindow = { from: number; to: number; };

/** The inputs of listing one repository's merged pull requests in a window. */
export type MergedPullsInput = { repo: string; window: MergeWindow; gh: Gh; };

/** One pull request of the pull requests list, as far as it is read. */
export type ListedPull = { number: number; created_at: string; updated_at?: string; merged_at: string | null; body: string | null; };

/** One entry of the issues list, as far as the open rows read it. */
export type OpenIssue = { number: number; pull_request?: unknown; };

/** The inputs of the two counted lists a run needs before it places a week: the repositories, the rows' repository, the window, and the budgeted reader. */
export type ListingsInput = { repos: string[]; rowRepo: string; window: MergeWindow; gh: ReturnType<typeof budgetedGh>; budget: number; };

/** The inputs of reading a REST list, one page at a time. */
export type PagedListInput = { gh: Gh; path: string; parameters?: string[]; done?: (page: unknown[]) => boolean; };

/** The inputs of the error a stopped listing throws: the budgeted reader that stopped, the budget, and the cause. */
export type ListingStop = { gh: ReturnType<typeof budgetedGh>; budget: number; cause: unknown; };

/** The inputs of reading the open rows, when the budget may stop the reading. */
export type OpenRowsInput = { rowRepo: string; gh: ReturnType<typeof budgetedGh>; };

/** The inputs of listing the open rows of the rows' repository. */
export type ListedRowsInput = { rowRepo: string; gh: Gh; };

/** The inputs of reading the GitHub events of the merged pull requests and rows: the pull requests, the rows' repository, the events the store holds, and the reader. */
export type MergedInput = { pulls: PullRequest[]; rowRepo: string; held: TraceEvent[]; gh: Gh; };

/** What a reading of the merged pull requests holds as it goes: what is merged and closed already, the events read, and the rows not read. */
export type MergedReading = { merged: Set<string>; closed: Set<number | null>; rowRepo: string; gh: Gh; events: TraceEvent[]; unreadRows: number[]; stopped: boolean; };

/** What of one pull request and the rows it closes is still to read. */
export type Pending = { pull: boolean; rows: number[]; };

/** The inputs of reading what is pending of one pull request. */
export type PullRead = { pull: PullRequest; pending: Pending; rowRepo: string; gh: Gh; };

/** The events read so far of a pull request, and what is still to read. */
export type PendingSink = { events: TraceEvent[]; left: Pending; };

/** The inputs of reading a pull request's own events. */
export type PendingPullInput = { pull: PullRequest; rowRepo: string; gh: Gh; };

/** The inputs of reading the events of the rows still pending. */
export type PendingRowsInput = { rowRepo: string; gh: Gh; };

/** The inputs of reading one pull request's events, with its repository as it is named. */
export type PullEventsInput = { pull: { number: number; repo: string; }; rowRepo: string; gh: Gh; };

/** The inputs of reading one subject a wake names. */
export type NamedRead = { subject: Named; rowRepo: string; gh: Gh; filedRows: Set<number>; validators: KeptValidators; };

/** A subject a wake named that could not be read, with the reason. */
export type NamedFailure = { subject: string; message: string; };

/** The inputs of reading the subjects the wakes of a window name. */
export type NamedEventsInput = { held: TraceEvent[]; since: number; rowRepo: string; gh: ReturnType<typeof budgetedGh>; validators?: KeptValidators; };

/** The lists one subject's reading adds to, and the repository, reader and validators it is read with. */
export type NamedOutcome = { rowRepo: string; gh: ReturnType<typeof budgetedGh>; filedRows: Set<number>; validators: KeptValidators; events: TraceEvent[]; unread: string[]; failed: NamedFailure[]; };

/** The inputs of recording a subject's reading that threw. */
export type NamedFailureInput = { rowRepo: string; validators: KeptValidators; unread: string[]; failed: NamedFailure[]; };

/** The items of one REST list, read page by page, and whether the reading reached what was wanted. */
export type PagedList = { items: unknown[]; reached: boolean; };
