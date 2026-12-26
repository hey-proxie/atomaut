/** Types of code-host-rows-audit. */

import type { RowsRun } from "./code-host-rows.ts";

/** The words a caller refuses in, for an answer that is not the shape the operation reads. */
export type AuditUnreadable = { unreadable: string };

/** The fields of a row a listing may be asked for. */
export type ListedIssueField = "number" | "title" | "body" | "labels" | "state" | "closedAt" | "stateReason" | "blockedBy";

/**
 * A row of a listing, with the fields asked for and no others, each as the listing gave it; a field the listing left out is absent (`blockedBy` absent is "the edges were not read", which is not "none"). `labels` are the
 * names of the row's labels.
 */
export type ListedIssue = {
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the listing as GitHub gave it: closedAt and stateReason are null when GitHub gives none (plugins/github/rows/reports/audit-reads.ts:43 passes the answer through), and left out when the field was not asked for (audit-reads.ts:42)
  number?: number; title?: string; body?: string; labels?: string[]; state?: string; closedAt?: string | null; stateReason?: string | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the listing as GitHub gave it: blockedBy is null when GitHub gives none (plugins/github/rows/reports/audit-reads.ts:43 passes the answer through), and left out when it was not asked for or not read (audit-reads.ts:42; the fake's blockedByUnread in fakes/code-host-audit.ts:252)
  blockedBy?: { totalCount?: number; nodes?: { number?: number; state?: string }[] } | null;
};

/** The fields of a pull request a listing may be asked for. */
export type ListedPullField = "number" | "body" | "headRefName" | "mergedAt";

/** A pull request of a listing, with the fields asked for and no others, each as the listing gave it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the listing as GitHub gave it: body and mergedAt are null when GitHub gives none (an open pull request has no mergedAt; plugins/github/rows/reports/audit-reads.ts:80 passes the answer through), and left out when the field was not asked for (audit-reads.ts:88-90)
export type ListedPull = { number?: number; body?: string | null; headRefName?: string; mergedAt?: string | null };

/**
 * One page of a listing: its rows, or the reason the answer is not a list. A listing here is ONE page: the audit asks for more until a page is short, and a page whose answer is not a list is `{ unreadable }`
 * with the words the caller refuses in (it is neither a refusal, which throws, nor a list).
 */
export type ListedPage<Row> = { rows: Row[] } | AuditUnreadable;

/** A pull request that GitHub resolves as closing a row, as the audit reads it. */
export type ClosingReference = { number: number; state: string; mergedAt: string | null };

/** One event of a row's timeline as the unwaited-stock count reads it: what happened, when, and the label it names (`null` when it names none). */
export type StockTimelineEvent = { event?: string; created_at?: string; label: { name?: string } | null };

/** A merged pull request that names a row as the one it closes. */
export type MergedCloser = { number: number; mergedAt: string };

/**
 * Each member is a named operation of what a caller asks, never a `gh` command line. A member takes the `run` its caller hands it where the caller keeps its own executor, and
 * THROWS (or answers `null` where its name says so) when the read is refused: none returns an empty list for "could not ask".
 */
export interface RowsAudit {
  /**
   * The numbers of the open issues of `repo` that GitHub's own search index reports (not pull requests), in the order it lists them: the second reading `fetchOpenIssuesChecked` compares its listing with. THROWS when the
   * read is refused; `{ unreadable }` when a line of the answer is not a number. From `ready-label-audit.ts`.
   * @param request the repository to read, and the runner that asks the code host
   * @param request.repo the repository whose open issues are listed
   * @param request.run the runner that asks the code host
   */
  reportedOpenIssueNumbersOf(request: { repo: string; run: RowsRun }): { numbers: number[] } | AuditUnreadable;

  /**
   * One page of the issues of `repo` in `state`, the newest `limit`, with `fields` of each (`milestone` keeps the rows of that milestone). THROWS when the read is refused; `{ unreadable }` (worded with `what`, the
   * population asked for) when the answer is not a list, and when a label of a row has no name. From `ready-label-audit.ts` (its walk asks for more until a page is short) and `unwaited-stock-rows.ts`.
   * @param request the issues to list, the fields of each, and the runner that asks the code host
   * @param request.repo the repository whose issues are listed
   * @param request.state which issues are listed: open, closed, or all
   * @param request.limit how many issues the page holds at most
   * @param request.fields the fields of each issue to read
   * @param request.milestone the title of the milestone whose issues are kept, when given
   * @param request.what the population asked for, worded into an unreadable answer
   * @param request.run the runner that asks the code host
   */
  issueListingOf(request: { repo: string; state: "open" | "closed" | "all"; limit: number; fields: readonly ListedIssueField[]; milestone?: string; what: string; run: RowsRun }): ListedPage<ListedIssue>;

  /**
   * {@link RowsAudit.issueListingOf} for the pull requests of `repo`, in `state`. From `ready-label-audit.ts`.
   * @param request the pull requests to list, the fields of each, and the runner that asks the code host
   * @param request.repo the repository whose pull requests are listed
   * @param request.state which pull requests are listed: open or closed
   * @param request.limit how many pull requests the page holds at most
   * @param request.fields the fields of each pull request to read
   * @param request.what the population asked for, worded into an unreadable answer
   * @param request.run the runner that asks the code host
   */
  pullListingOf(request: { repo: string; state: "open" | "closed"; limit: number; fields: readonly ListedPullField[]; what: string; run: RowsRun }): ListedPage<ListedPull>;

  /**
   * For each of `numbers` (issues of `repo`), the pull requests GitHub resolves as closing it (the issue's own `closedByPullRequestsReferences`), in one round trip; no number makes no call. THROWS when the read is
   * refused; `{ unreadable }` when the answer is not JSON, has no repository, or lacks the row. From `ready-label-audit.ts`.
   * @param request the issues to read, and the runner that asks the code host
   * @param request.repo the repository the issues are in
   * @param request.numbers the numbers of the issues
   * @param request.run the runner that asks the code host
   */
  closingReferencesOf(request: { repo: string; numbers: number[]; run: RowsRun }): { references: Map<number, ClosingReference[]> } | AuditUnreadable;

  /**
   * For each of `numbers` (issues of `repo`), when it was last reopened (ISO), or `null` when it never was, in one round trip; no number makes no call. Throws and answers `{ unreadable }` as {@link RowsAudit.closingReferencesOf}. From `ready-label-audit.ts`.
   * @param request the issues to read, and the runner that asks the code host
   * @param request.repo the repository the issues are in
   * @param request.numbers the numbers of the issues
   * @param request.run the runner that asks the code host
   */
  latestReopenedAtOf(request: { repo: string; numbers: number[]; run: RowsRun }): { reopenedAt: Map<number, string | null> } | AuditUnreadable;

  /**
   * For each of `numbers` (pull requests of `repo`), the issues it declares it closes (the pull request's own `closingIssuesReferences`), in one round trip; no number makes no call. Throws and answers `{ unreadable }` as {@link RowsAudit.closingReferencesOf}. From `ready-label-audit.ts`.
   * @param request the pull requests to read, and the runner that asks the code host
   * @param request.repo the repository the pull requests are in
   * @param request.numbers the numbers of the pull requests
   * @param request.run the runner that asks the code host
   */
  closingIssueReferencesOf(request: { repo: string; numbers: number[]; run: RowsRun }): { references: Map<number, number[]> } | AuditUnreadable;

  /**
   * When `label` was last put on row `number` of `repo` (ISO), or `null` when the timeline holds no such event. THROWS when the read is refused. From `ready-label-audit.ts` (the dead-claim check's clock).
   * @param request the row, the label, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.label the name of the label
   * @param request.run the runner that asks the code host
   */
  newestLabeledAtOf(request: { repo: string; number: number; label: string; run: RowsRun }): string | null;

  /**
   * When the newest comment of row `number` of `repo` was made (ISO), or `null` when it has none. THROWS when the read is refused. From `ready-label-audit.ts`.
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  newestCommentAtOf(request: { repo: string; number: number; run: RowsRun }): string | null;

  /**
   * The description of the milestone titled `title` in `repo`, or `null` when there is none or it has no description. THROWS when the read is refused or the answer is not JSON. From `ready-label-audit.ts`.
   * @param request the milestone to read, and the runner that asks the code host
   * @param request.repo the repository the milestone is in
   * @param request.title the title of the milestone
   * @param request.run the runner that asks the code host
   */
  milestoneDescriptionOf(request: { repo: string; title: string; run: RowsRun }): string | null;

  /**
   * When the newest `blocked_by_added` event of row `holder` that names `blocker` happened (ISO), or `null` when its timeline holds none. THROWS when the read is refused. From `ready-label-audit.ts`.
   * @param request the row, the row that blocks it, and the runner that asks the code host
   * @param request.repo the repository the rows are in
   * @param request.holder the number of the row that is blocked
   * @param request.blocker the number of the row that blocks it
   * @param request.run the runner that asks the code host
   */
  blockedByAddedAtOf(request: { repo: string; holder: number; blocker: number; run: RowsRun }): string | null;

  /**
   * The events of row `number` of `repo`, every page, each projected to its name, its time and the label it names. THROWS when the read is refused or a line of the answer is not JSON. From `unwaited-stock-rows.ts`.
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  stockTimelineEventsOf(request: { repo: string; number: number; run: RowsRun }): StockTimelineEvent[];

  /**
   * The names of the labels of row `number` of `repo` and its state (GitHub's word: `OPEN`, `CLOSED`). THROWS when the read is refused or the answer is not JSON. From `unpark-satisfied.ts`.
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  rowLabelsAndStateOf(request: { repo: string; number: number; run: RowsRun }): { labels: string[]; state: string };

  /**
   * The merged pull requests GitHub resolves as closing row `number` of `repo`. THROWS when the read is refused or the answer carries no list of them: an empty answer read off a refusal would say "nothing merged". From `unpark-satisfied.ts`.
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  mergedClosersOf(request: { repo: string; number: number; run: RowsRun }): MergedCloser[];

  /**
   * When row `number` of `repo` closed (epoch ms), or `null` when it has not or the time is not one. THROWS when the read is refused. From `unpark-satisfied.ts`.
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  closedAtOf(request: { repo: string; number: number; run: RowsRun }): number | null;

  /**
   * Sets the repository variable `variable` of `repo` to `value`. THROWS when the write is refused. From `work-tick.ts` (the tick's heartbeat).
   * @param request the variable to set, and the runner that asks the code host
   * @param request.repo the repository the variable is set in
   * @param request.variable the name of the variable
   * @param request.value the value the variable is set to
   * @param request.run the runner that asks the code host
   */
  writeHeartbeatVariable(request: { repo: string; variable: string; value: string; run: RowsRun }): void;
}
