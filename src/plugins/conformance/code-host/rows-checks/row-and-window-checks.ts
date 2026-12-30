/** What the rows' first reads and writes must do when refused: rows, windows, incidents, approvals and comments. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";

export const ROW_AND_WINDOW_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make answers null or throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    refusedReadsAnswerNullOrReason(rows, probe.repository);
    refusedAdapterReadsAnswerNull(rows, probe.repository);
    refusedRowsAndWindowsThrow(rows, probe.repository);
  }),
  "a write the rows could not make throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    expect(doesThrow(() => rows.closeRowWithComment({ row: 1, repo: repository, comment: "done", run: refused })) && doesThrow(() => rows.postRowComment({ repo: repository, row: 1, body: "b", run: refused }))
      && doesThrow(() => rows.commentOnIssue({ repo: repository, issue: 1, body: "b", run: refused })) && doesThrow(() => rows.editComment({ repo: repository, id: 1, body: "b", run: refused })), "a comment or a close that was refused must throw");
    expect(doesThrow(() => rows.disableAutoMergeOf({ number: "1", repo: repository, run: refused })) && doesThrow(() => rows.readyPullRequest({ number: 1, repo: repository, run: refused })) && doesThrow(() => rows.dequeuePullRequestOf({ pullId: "x", run: refused })), "a merge or a readiness change that was refused must throw");
    expect(doesThrow(() => rows.createRow({ repo: repository, title: "t", labels: [], body: "b", run: () => "created, and no address printed" })), "a row filed that printed no address must throw: a row filed and not numbered would be filed again");
  }),
};

function refusedReadsAnswerNullOrReason(rows: CodeHostRows, repository: string): void {
  expect(rows.openIncidentsOf(repository, refused) === null && rows.closedIncidentsOf(repository, refused) === null && rows.openPullBodiesOf(repository, refused) === null, "a list of incidents or pull requests that could not be read must be null: null is never 'none'");
  expect(rows.commentsSince({ repo: repository, since: 0, run: () => null }) === null, "comments that could not be read must be null: null is never 'no comment'");
  expect(rows.approvalFactsOf({ repo: repository, number: 1, head: "a".repeat(40) }, refused) === null && rows.pullRequestFieldsOf({ repo: repository, number: 1, fields: "number", run: refused }) === null, "approval facts and a pull request's fields that could not be read must be null");
  const heads = rows.readOpenPullHeads(repository, refused, 100);
  expect(!heads.read && isString(heads.reason) && heads.reason !== "", "open pull request heads that could not be read must say why, and never be an empty list");
}

function refusedAdapterReadsAnswerNull(rows: CodeHostRows, repository: string): void {
  const adapter = rows.ticketAdapter({ run: refused, scope: repository });
  expect(adapter.readItem({ tracker: rows.tracker, scope: repository, id: 1 }) === null && adapter.readOpenItems() === null, "an item or the open items that could not be read must be null: null is never an empty board");
}

function refusedRowsAndWindowsThrow(rows: CodeHostRows, repository: string): void {
  expect(doesThrow(() => rows.readRowsByLabel({ label: "x", state: "OPEN", select: "number", run: refused })) && doesThrow(() => rows.readClaimedRows({ run: refused })), "rows by label that could not be read must throw: never nobody holds a row");
  expect(doesThrow(() => rows.readRowsSince({ ask: { kind: "issues", states: ["OPEN"], orderBy: "CREATED_AT", repo: repository, select: "number", newest: 1 }, run: refused })), "a window of rows that could not be read must throw: never an empty window");
  expect(doesThrow(() => rows.queueEntriesOf({ repo: repository, branch: "main", run: refused })) && doesThrow(() => rows.checkRunsOfHead(repository, "a".repeat(40), refused)), "queue entries and check runs that could not be read must throw");
}
