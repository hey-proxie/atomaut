/** What a refused run must do to the reads and writes of the board, the health and retro readings, the DORA reader and the trace. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsCall } from "../rows-checks.types.ts";

export const BOARD_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the board, the health and retro readings, the DORA reader and the trace throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = { ...boardRepositoryReads(rows, repository), ...boardListingReads(rows, repository), ...boardItemReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    expect(rows.draftReleaseOf({ repo: repository, tag: "t", run: refused }) === null, "a release that could not be read is null: null is never 'a draft'");
  }),
  "a write the rows could not make for the board throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      createDiscussion: () => rows.createDiscussion({ repositoryId: "r", categoryId: "c", title: "t", body: "b", run: refused }), updateDiscussion: () => rows.updateDiscussion({ discussionId: "d", body: "b", run: refused }),
      createDraftRelease: () => rows.createDraftRelease({ repo: repository, tag: "t", file: "f.pdf", title: "t", notes: "n", run: refused }), uploadReleaseAsset: () => rows.uploadReleaseAsset({ repo: repository, tag: "t", file: "f.pdf", run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
};

function boardRepositoryReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    teamRepositoriesTextOf: () => rows.teamRepositoriesTextOf({ org: "o", team: "t", run: refused }), lastMergeTextOf: () => rows.lastMergeTextOf({ repo: repository, window: 10, run: refused }),
    releaseRunsOf: () => rows.releaseRunsOf({ repo: repository, window: 10, run: refused }), releaseJobsOf: () => rows.releaseJobsOf({ repo: repository, runId: 1, window: 10, shape: "named", run: refused }),
    changesetNamesOf: () => rows.changesetNamesOf({ repo: repository, run: refused }), openRowLabelsOf: () => rows.openRowLabelsOf({ repo: repository, limit: 10, run: refused }), openPullsNamingRowsOf: () => rows.openPullsNamingRowsOf({ repo: repository, limit: 10, run: refused }),
    commitAndParentsTextOf: () => rows.commitAndParentsTextOf({ repo: repository, ref: "v1", run: refused }), releasesOf: () => rows.releasesOf({ repo: repository, run: refused }), hasIssuesEnabled: () => rows.hasIssuesEnabled({ repo: repository, run: refused }),
    compareRangeOf: () => rows.compareRangeOf({ repo: repository, base: "a", head: "b", run: refused }), pullMergeOf: () => rows.pullMergeOf({ repo: repository, number: 1, run: refused }),
  };
}

function boardListingReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    issuePageOf: () => rows.issuePageOf({ repo: repository, after: null, run: refused }), allMilestonesOf: () => rows.allMilestonesOf({ repo: repository, run: refused }), discussionCategoriesOf: () => rows.discussionCategoriesOf({ owner: "o", name: "n", run: refused }),
    discussionEditionsOf: () => rows.discussionEditionsOf({ owner: "o", name: "n", categoryId: "c", run: refused }), rowsListedIn: () => rows.rowsListedIn({ repo: repository, state: "open", limit: 10, fields: "number", run: refused }),
    pullsListedIn: () => rows.pullsListedIn({ repo: repository, state: "open", limit: 10, fields: "number", run: refused }), windowRowsTextOf: () => rows.windowRowsTextOf({ repo: repository, since: "2026-01-01T00:00:00Z", run: refused }),
    editionCommentCountOf: () => rows.editionCommentCountOf({ repo: repository, issue: "1", since: "2026-01-01T00:00:00Z", title: "t", run: refused }), commentBodiesOfIssue: () => rows.commentBodiesOfIssue({ repo: repository, number: 1, run: refused }),
    workflowRunListOf: () => rows.workflowRunListOf({ repo: repository, workflow: "w.yml", fields: "event", limit: 10, run: refused }), workflowCreatedAtOf: () => rows.workflowCreatedAtOf({ repo: repository, workflow: "w.yml", run: refused }),
  };
}

function boardItemReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    boardItemsPageOf: () => rows.boardItemsPageOf({ owner: "o", number: 1, cursor: null, run: refused }), touchedItemTextOf: () => rows.touchedItemTextOf({ owner: "o", repo: repository, project: 1, issue: 1, run: refused }),
    roadmapFactsOf: () => rows.roadmapFactsOf({ repo: repository, numbers: [1], run: refused }), commentAuthorOf: () => rows.commentAuthorOf({ repo: repository, id: "1", run: refused }),
    headedCommentIdsText: () => rows.headedCommentIdsText({ repo: repository, row: "1", since: "2026-01-01T00:00:00Z", heading: "h", run: refused }), orgCommentsSinceOf: () => rows.orgCommentsSinceOf({ repo: repository, since: "2026-01-01T00:00:00Z", loginPrefix: "x-", run: refused }),
    issuesSinceOf: () => rows.issuesSinceOf({ repo: repository, since: "2026-01-01T00:00:00Z", run: refused }), labeledEventsOfRow: () => rows.labeledEventsOfRow({ repo: repository, number: 1, run: refused }),
    rowSnapshotOf: () => rows.rowSnapshotOf({ repo: repository, number: 1, run: refused }), apiTextOf: () => rows.apiTextOf({ args: ["x"], run: refused }),
  };
}
