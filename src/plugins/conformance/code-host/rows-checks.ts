/** The conformance checks of the optional rows group (contract 1.10): what its operations answer, which reads and writes must throw when refused, and the rules for arming. */

import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import { expect, hasFunctions, isString } from "../suite.ts";
import { refused, withRows, withRunRows, doesThrow } from "../rows-support.ts";
import { TAIL_OPERATIONS } from "../rows-tail.ts";
import type { Conditional } from "../suite.types.ts";
import type { RowsAsyncCall, RowsCall } from "./rows-checks.types.ts";
import type { Subject } from "../rows-support.types.ts";

/** The operations of the optional `rows` group (contract 1.11), as a function each; the other members are values. */
const BASE_ROWS_OPERATIONS = ["ticketAdapter", "latestApprovals", "approvalFactsOf", "keyedCommentsOf", "postRowComment", "createRow", "editComment", "reviewsOf", "mergedWindowOf", "openPullFieldsOf", "readDisarmSeat", "disableAutoMergeOf",
  "boardFiledRow", "briefChairmanOnPull", "headOfChange", "checkRunsOfHead", "workflowRunsOf", "jobsOfRun", "failedLogOfRun", "stateOfRow", "redRunOfHead", "rerunFailedJobsOf", "closeRowWithComment", "commentsSince", "conditionalGetArgs",
  "pullViewArgs", "pullTextOf", "branchRefTextOf", "addedFilesTextOf", "fileAtTextOf", "defaultBranchFileTextOf", "commentOnIssue", "openIncidentsOf", "readOpenPullHeads", "openPullBodiesOf", "outsideArmListArgs", "readyPullRequest",
  "ensureTriageLabel", "isIssueOnBoard", "boardItemOf", "pullRequestFieldsOf", "queueEntriesOf", "mergeGroupRunCountOf", "dequeuePullRequestOf", "jobLogOf", "closedIncidentsOf", "createIncident", "closeIncident",
  "forgetRefusedReads", "isRowsByLabelRead", "readUnlessRefused", "readRowsByLabel", "readClaimedRows", "sincePageArguments", "isSinceRead", "parsePage", "foldPage", "readRowsSince", "readRowsSinceAsync", "asListJson", "readMergedPullRequests",
  "testsFirstReadsOf", "ownRun", "armedQueryArgs", "armedFromApi", "armedReason", "armedNodeOf", "armedReasonOf", "ejectionQueryArgs", "queueEjectionOf", "readQueueEjection", "openBlockersOf", "openBlockersOfRow",
  "labelsOfRow", "readPullComments", "commentOnPull", "addLabelsToPull", "readPullForArming", "pullStateOf", "armPullAuto", "settledReason", "armMergeOf", "trunkRunsPage", "readQueueSeat", "jumpToFront",
  "dequeueByHandCommand", "graphqlPoolOf", "openPullRequestsQueryArgs", "readOpenPullNodes", "isMergedPull", "isArmedPull", "readSweepFacts", "isCrossRepositoryPull", "readOutsideArmListed", "requiredContextsOf",
  "checkRunsOfCommit", "mainTipDateOf", "behindByOf", "closingIssuesOf", "recentClosesPrsOf", "pullForGuard", "pullForCiGate", "pullOutcomeOf", "openPullsOfBranch", "openPullsForQueue", "mergeQueuedPull",
  "compareWithMain", "deleteBranchOf", "gateRun", "runTogether", "unlabeledEventsOf", "labeledEventTimesOf", "newestLabellerOf", "commentActivityOf", "rowTimelineOf", "waitRefOf", "incidentItemOf", "rowBodyOf",
  "rowStateAndNewestComment", "rowForPromotion", "issueEventsPage", "closedPullsPage", "tagExistsOn", "newestCommentsOf", "recentlyClosedRowsOf", "commentOnRow", "commentBodiesOfRow", "addLabelToRow", "removeLabelFromRow",
  "setRowBody", "ensureLabel", "fileLabelledRow", "addLabelToRowByApi", "markPullReady", "addRowToProject", "setProjectStatus", "readRequiredContexts", "mainTipOf", "pullsOfBranch", "newestMergedPulls", "openPullListArgs",
  "pullFileNamesOf", "commitShasOf", "compareDiffOf", "failingCheckNamesAt", "checkRunSummariesAt", "mergeGroupRunsOf", "jobsOfMergeGroupRun", "actionsJobOf", "openRowsOf", "labelNamesWithPrefix", "closedClaimedRowsOf",
  "closedRowsCarryingLabels",
  "titleAndCommentsOf", "labelNamesOfRow", "rowStateOf", "labelsBodyTitleOf", "closeHomeRowWithComment", "fileRowWithLabels", "lastLabelEventOf", "markedCommentsOf", "isPullQueued", "pullStateWordOf", "issueStateAndLabelsOf",
  "firstCommentTimeStartingWith", "ownRunWithin", "readRestJson",
  "ensureLabelArgs", "readRestRow", "readRestComments", "setRowLabels", "editRowLabels",
  "argumentsRunOf", "blockerRowOf", "newestOpenRowsText", "setBoardItemOption", "fileRowFromArguments", "milestonesOf", "milestoneTitlesOf", "addLabelsToRowIn", "bodyTextOfRowIn", "milestoneTitleOfRow",
  "roadmapItemsOf", "roadmapFieldOf",
  "blockedByOf", "bodyAndLabelsOf", "rowShapeFactsOf", "hasRowLabel", "openPullReviewsOf", "commitsOfPull", "closingPullsOf", "crossReferencingPullsOf", "changedPathsOfPull", "openPullsWithFilesOf", "pullFilePathsOf",
  "ensureLabelIn", "addLabelToRowIn", "compareShaWithMain",
  "labelEventsOf", "removeLabelsFromRow", "closingTimelineTextOf", "closedRowListingTextOf", "labelEventLogTextOf", "pullStatesOf", "pullStatesOfBranchIn", "rowFactsIn", "openRestListingOf", "rowBodyIn",
  "runnerWith", "asyncRunnerWith", "commentOnRowByInput", "rowSnapshotOf", "apiTextOf", "conditionalGetOf",
  "readRowAsync", "commentOnRowAsync", "removeLabelAsync", "addLabelAsync", "issueCommentsAsync", "openPullChecksAsync", "restGetAsync", "pullReviewDecisionAsync",
  "teamRepositoriesTextOf", "lastMergeTextOf", "releaseRunsOf", "releaseJobsOf", "changesetNamesOf", "openRowLabelsOf", "openPullsNamingRowsOf",
  "commitAndParentsTextOf", "releasesOf", "hasIssuesEnabled", "compareRangeOf", "pullMergeOf",
  "issuePageOf", "allMilestonesOf", "discussionCategoriesOf", "discussionEditionsOf", "createDiscussion", "updateDiscussion", "draftReleaseOf", "createDraftRelease", "uploadReleaseAsset", "rowsListedIn", "pullsListedIn",
  "windowRowsTextOf", "editionCommentCountOf", "commentBodiesOfIssue", "workflowRunListOf", "workflowCreatedAtOf", "boardItemsPageOf", "touchedItemTextOf", "roadmapFactsOf", "commentAuthorOf", "headedCommentIdsText",
  "orgCommentsSinceOf", "issuesSinceOf", "labeledEventsOfRow",
] as const satisfies readonly (keyof CodeHostRows)[];

/** Every operation of the group, the last sections' (A11-160, step 9) among them. */
const ROWS_OPERATIONS: readonly string[] = [...BASE_ROWS_OPERATIONS, ...TAIL_OPERATIONS];

export const ROWS_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "the rows are the operations row mode asks of the code host": withRows("row mode's operations are not asked", ({ rows }) => {
    expect(hasFunctions(rows, ROWS_OPERATIONS), `rows is an object with ${ROWS_OPERATIONS.join(", ")} functions`);
    expect(rows.acts === "through-run" || rows.acts === "on-its-own-state", "rows.acts must be through-run or on-its-own-state");
    expect(isString(rows.tracker) && rows.tracker !== "" && isString(rows.openItemsQuery) && rows.openItemsQuery !== "", "rows.tracker and rows.openItemsQuery must be text");
    expect(Number.isSafeInteger(rows.sincePageSize) && rows.sincePageSize > 0 && Number.isSafeInteger(rows.projectItemsPage) && rows.projectItemsPage > 0, "rows.sincePageSize and rows.projectItemsPage must be whole numbers above 0");
    expect(Array.isArray(rows.corePoolProbe) && rows.corePoolProbe.every(isString), "rows.corePoolProbe must be a list of arguments");
    expect(isString(rows.command) && rows.command !== "", "rows.command must be the name of the program the code host starts");
  }),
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
  "the rows' pure helpers answer as the callers that sweep approvals and fold pages expect": withRows("no helper is asked", ({ rows }) => {
    const reviews = [
      { reviewer: "a", state: "APPROVED", commitId: "1", submittedAt: "2026-10-01T00:00:00Z" }, { reviewer: "a", state: "CHANGES_REQUESTED", commitId: "2", submittedAt: "2026-10-02T00:00:00Z" },
      { reviewer: "b", state: "COMMENTED", commitId: "3", submittedAt: "2026-10-03T00:00:00Z" }, { reviewer: "b", state: "APPROVED", commitId: "4", submittedAt: "2026-10-04T00:00:00Z" },
    ];
    expect(JSON.stringify(rows.latestApprovals(reviews).map(({ reviewer }) => reviewer)) === '["b"]', "an approval stands only until its reviewer's newest opinion changes it: a is not an approver after asking for changes");
    const ask = { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo: "o/r", select: "number", newest: 1 } as const;
    expect(rows.isSinceRead(rows.sincePageArguments(ask, null)) && !rows.isRowsByLabelRead(rows.sincePageArguments(ask, null)), "a window page is recognised as a window page, and not as a read by label");
    const listed = rows.asListJson({ labels: { nodes: [{ name: "x" }] }, number: 1 });
    expect(Array.isArray(listed.labels) && listed.number === 1, "asListJson must turn a connection into its list and leave a scalar alone");
    expect(doesThrow(() => rows.parsePage("{}", ask)), "a page that is not a connection must throw: 'could not read' is never an empty page");
  }),
  "a read the rows could not make for arming, the merge guard and the queue throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = { ...armingReads(rows, repository), ...mergeGuardReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for arming, the merge and the queue throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      commentOnPull: () => rows.commentOnPull({ repo: repository, number: 1, body: "b", run: refused }), addLabelsToPull: () => rows.addLabelsToPull({ repo: repository, number: "1", labels: ["x"], run: refused }),
      armPullAuto: () => rows.armPullAuto({ repo: repository, number: 1, run: refused }), jumpToFront: () => rows.jumpToFront({ id: "x", headOid: "a".repeat(40), run: refused }), mergeQueuedPull: () => rows.mergeQueuedPull({ number: 1, run: refused }),
      deleteBranchOf: () => rows.deleteBranchOf({ repo: repository, branch: "b", run: refused }), armMergeOf: () => rows.armMergeOf({ repo: repository, number: "1", run: refused }, { sleep: () => undefined, attempts: 1, error: () => undefined }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused${name === "armMergeOf" ? " and nothing explains the refusal (not settled, not armed meanwhile)" : ""}`);
  }),
  "a read the rows could not make for the work gate throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = { ...workGateEventReads(rows, repository), ...workGateStateReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    refusedWorkGateAnswersAreNull(rows, repository);
  }),
  "a write the rows could not make for the work gate throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      commentOnRow: () => rows.commentOnRow({ number: 1, body: "b", run: refused }), addLabelToRow: () => rows.addLabelToRow({ number: 1, label: "x", run: refused }),
      removeLabelFromRow: () => rows.removeLabelFromRow({ number: 1, label: "x", run: refused }), setRowBody: () => rows.setRowBody({ number: 1, body: "b", run: refused }),
      ensureLabel: () => rows.ensureLabel({ name: "x", description: "d", run: refused }), fileLabelledRow: () => rows.fileLabelledRow({ title: "t", label: "x", body: "b", run: refused }),
      addLabelToRowByApi: () => rows.addLabelToRowByApi({ repo: repository, number: 1, label: "x", run: refused }), markPullReady: () => rows.markPullReady({ number: 1, run: refused }),
      addRowToProject: () => rows.addRowToProject({ owner: "o", projectNumber: 1, url: "https://github.com/o/r/issues/1", run: refused }),
      setProjectStatus: () => rows.setProjectStatus({ owner: "o", projectNumber: 1, url: "https://github.com/o/r/issues/1", status: "Ready", run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
  "a read the rows could not make for wake throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = wakeReads(rows, repository);
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for wake throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      closeHomeRowWithComment: () => rows.closeHomeRowWithComment({ number: 1, comment: "c", run: refused }), fileRowWithLabels: () => rows.fileRowWithLabels({ title: "t", body: "b", labels: ["x"], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
    void repository;
  }),
  "a read the rows could not make for the claim throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads: Record<string, RowsCall> = {
      readRestRow: () => rows.readRestRow({ repo: repository, number: 1, run: refused }), readRestComments: () => rows.readRestComments({ repo: repository, number: 1, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    void repository;
  }),
  "a write the rows could not make for the claim throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      setRowLabels: () => rows.setRowLabels({ repo: repository, number: 1, labels: ["x"], run: refused }),
      editRowLabels: () => rows.editRowLabels({ repo: repository, number: 1, remove: ["x"], add: [], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
    void repository;
  }),
  "a read the rows could not make for the filing of rows throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = filingReads(rows, repository);
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    refusedBlockerAndRunnerAnswers(rows, repository);
  }),
  "a write the rows could not make for the filing of rows throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      setBoardItemOption: () => rows.setBoardItemOption({ itemId: "i", projectId: "p", fieldId: "f", optionId: "o", run: refused }), fileRowFromArguments: () => rows.fileRowFromArguments({ argv: ["--title", "t"], run: refused }),
      addLabelsToRowIn: () => rows.addLabelsToRowIn({ repo: repository, number: 1, labels: ["x"], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
    void repository;
  }),
  "a read the rows could not make for the claim's rules throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads: Record<string, RowsCall> = {
      blockedByOf: () => rows.blockedByOf({ repo: repository, number: 1, run: refused }), bodyAndLabelsOf: () => rows.bodyAndLabelsOf({ repo: repository, number: 1, run: refused }), rowShapeFactsOf: () => rows.rowShapeFactsOf({ repo: repository, number: 1, run: refused }),
      hasRowLabel: () => rows.hasRowLabel({ repo: repository, number: 1, label: "x", run: refused }), openPullReviewsOf: () => rows.openPullReviewsOf({ repo: repository, limit: 10, run: refused }),
      commitsOfPull: () => rows.commitsOfPull({ repo: repository, number: 1, run: refused }), closingPullsOf: () => rows.closingPullsOf({ repo: repository, number: 1, run: refused }),
      crossReferencingPullsOf: () => rows.crossReferencingPullsOf({ repo: repository, number: 1, run: refused }), changedPathsOfPull: () => rows.changedPathsOfPull({ repo: repository, number: 1, run: refused }),
      openPullsWithFilesOf: () => rows.openPullsWithFilesOf({ repo: repository, run: refused }), pullFilePathsOf: () => rows.pullFilePathsOf({ repo: repository, number: 1, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    expect(rows.compareShaWithMain({ repo: repository, sha: "a".repeat(40), run: refused }) === null, "a compare that could not be made is null: null is never 'nothing changed'");
  }),
  "a write the rows could not make for the claim's rules throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      ensureLabelIn: () => rows.ensureLabelIn({ repo: repository, name: "x", run: refused }), addLabelToRowIn: () => rows.addLabelToRowIn({ repo: repository, number: 1, label: "x", run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
  "a read the rows could not make for the other claim and row files throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads: Record<string, RowsCall> = {
      labelEventsOf: () => rows.labelEventsOf({ repo: repository, row: 1, run: refused }), closingTimelineTextOf: () => rows.closingTimelineTextOf({ repo: repository, number: 1, run: refused }),
      closedRowListingTextOf: () => rows.closedRowListingTextOf({ repo: repository, limit: 10, run: refused }), labelEventLogTextOf: () => rows.labelEventLogTextOf({ repo: repository, run: refused }),
      pullStatesOf: () => rows.pullStatesOf({ repo: repository, limit: 10, run: refused }), pullStatesOfBranchIn: () => rows.pullStatesOfBranchIn({ repo: repository, branch: "b", run: refused }),
      rowFactsIn: () => rows.rowFactsIn({ repo: repository, number: 1, run: refused }), openRestListingOf: () => rows.openRestListingOf({ repo: repository, kind: "issues", run: refused }), rowBodyIn: () => rows.rowBodyIn({ repo: repository, number: 1, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for the other claim and row files throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      removeLabelsFromRow: () => rows.removeLabelsFromRow({ repo: repository, number: 1, labels: ["x"], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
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
  "an async read or write the rows could not make rejects, so no caller reads it as done": withRunRows("no refused run is asked", async ({ rows, probe }) => {
    await expectRefusedAsyncCallsReject(rows, probe.repository);
    const removal = () => rows.removeLabelAsync({ repo: probe.repository, number: 1, label: "x", run: () => Promise.reject(Object.assign(new Error("Command failed"), { stderr: "gh: Label does not exist (HTTP 404)" })) });
    expect(!(await isRejected(removal)), "removeLabelAsync must resolve when the label is already absent, and only then");
  }),
};

export const ROWS_RULE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "the rows' rules for arming answer as the callers that arm and guard expect": withRows("no rule is asked", ({ rows }) => {
    expect(!rows.armedFromApi(null) && !rows.armedFromApi({}) && rows.armedFromApi({ merged: true }) && rows.armedFromApi({ autoMergeRequest: { enabledAt: "t" } }) && rows.armedFromApi({ mergeQueueEntry: { state: "QUEUED" } }),
      "a pull request is armed when it merged, auto-merges or sits in the merge queue, and nobody has armed one that is none of those");
    armedReasonRules(rows);
    const blockers = rows.openBlockersOf({ blockedBy: { nodes: [node("OPEN"), { number: 5, state: "CLOSED" }, { number: 6 }] } });
    expect(JSON.stringify(blockers) === "[4,6]", "a blocker is open unless it is known closed");
    expect(rows.openBlockersOf({}) === null && rows.openBlockersOf({ blockedBy: { nodes: [{ number: 5, state: "CLOSED" }], totalCount: 3 } }) === null, "a list that cannot be trusted whole is null, never 'no blockers'");
    queueEjectionRules(rows);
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

function armingReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    armedNodeOf: () => rows.armedNodeOf({ number: 1, repo: repository, run: refused }), armedReasonOf: () => rows.armedReasonOf({ repo: repository, number: "1", run: refused }), readQueueEjection: () => rows.readQueueEjection({ number: 1, repo: repository, run: refused }),
    openBlockersOfRow: () => rows.openBlockersOfRow({ repo: repository, number: 1, run: refused }), labelsOfRow: () => rows.labelsOfRow({ repo: repository, number: 1, run: refused }), readPullComments: () => rows.readPullComments({ repo: repository, number: 1, run: refused }),
    readPullForArming: () => rows.readPullForArming({ repo: repository, number: "1", run: refused }), pullStateOf: () => rows.pullStateOf({ repo: repository, number: "1", run: refused }), trunkRunsPage: () => rows.trunkRunsPage({ repo: repository, workflow: "ci.yml", page: 1, perPage: 10, run: refused }),
    readQueueSeat: () => rows.readQueueSeat({ repo: repository, number: "1", run: refused }), readOpenPullNodes: () => rows.readOpenPullNodes({ repo: repository, run: refused }), isMergedPull: () => rows.isMergedPull({ repo: repository, number: "1", run: refused }),
  };
}

function mergeGuardReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    isArmedPull: () => rows.isArmedPull({ repo: repository, number: "1", run: refused }), readSweepFacts: () => rows.readSweepFacts({ repo: repository, number: "1", run: refused }), readOutsideArmListed: () => rows.readOutsideArmListed({ repo: repository, limit: 10, run: refused }),
    requiredContextsOf: () => rows.requiredContextsOf({ repo: repository, run: refused }), checkRunsOfCommit: () => rows.checkRunsOfCommit({ repo: repository, sha: "a".repeat(40), run: refused }), mainTipDateOf: () => rows.mainTipDateOf({ repo: repository, run: refused }),
    behindByOf: () => rows.behindByOf({ repo: repository, head: "a".repeat(40), run: refused }), closingIssuesOf: () => rows.closingIssuesOf({ repo: repository, number: 1, run: refused }), recentClosesPrsOf: () => rows.recentClosesPrsOf({ repo: repository, run: refused }),
    pullForGuard: () => rows.pullForGuard({ repo: repository, number: 1, run: refused }), pullForCiGate: () => rows.pullForCiGate({ repo: repository, number: 1, run: refused }), pullOutcomeOf: () => rows.pullOutcomeOf({ repo: repository, number: 1, run: refused }),
    openPullsOfBranch: () => rows.openPullsOfBranch({ repo: repository, branch: "b", run: refused }), openPullsForQueue: () => rows.openPullsForQueue({ run: refused }), compareWithMain: () => rows.compareWithMain({ repo: repository, branch: "b", run: refused }),
  };
}

function workGateEventReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    unlabeledEventsOf: () => rows.unlabeledEventsOf({ repo: repository, number: 1, run: refused }), labeledEventTimesOf: () => rows.labeledEventTimesOf({ number: 1, label: "x", run: refused }),
    newestLabellerOf: () => rows.newestLabellerOf({ number: 1, label: "x", run: refused }), commentActivityOf: () => rows.commentActivityOf({ number: 1, run: refused }),
    rowTimelineOf: () => rows.rowTimelineOf({ repo: repository, number: 1, run: refused }), waitRefOf: () => rows.waitRefOf({ repo: repository, number: 1, run: refused }), incidentItemOf: () => rows.incidentItemOf({ ref: `${repository}#1`, run: refused }),
    rowBodyOf: () => rows.rowBodyOf({ number: 1, run: refused }), rowForPromotion: () => rows.rowForPromotion({ repo: repository, number: 1, run: refused }), issueEventsPage: () => rows.issueEventsPage({ repo: repository, page: 1, pageSize: 10, run: refused }),
  };
}

function workGateStateReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    closedPullsPage: () => rows.closedPullsPage({ repo: repository, page: 1, pageSize: 10, run: refused }), mainTipOf: () => rows.mainTipOf({ run: refused }), pullsOfBranch: () => rows.pullsOfBranch({ branch: "b", limit: 10, run: refused }),
    newestMergedPulls: () => rows.newestMergedPulls({ run: refused }), pullFileNamesOf: () => rows.pullFileNamesOf({ number: 1, run: refused }), commitShasOf: () => rows.commitShasOf({ repo: repository, number: 1, run: refused }),
    compareDiffOf: () => rows.compareDiffOf({ repo: repository, base: "main", head: "a".repeat(40), run: refused }), failingCheckNamesAt: () => rows.failingCheckNamesAt({ repo: repository, commit: "a".repeat(40), run: refused }),
    checkRunSummariesAt: () => rows.checkRunSummariesAt({ repo: repository, commit: "a".repeat(40), run: refused }), mergeGroupRunsOf: () => rows.mergeGroupRunsOf({ repo: repository, withConclusion: true, run: refused }),
    jobsOfMergeGroupRun: () => rows.jobsOfMergeGroupRun({ repo: repository, runId: 1, run: refused }), actionsJobOf: () => rows.actionsJobOf({ repo: repository, jobId: "1", run: refused }), openRowsOf: () => rows.openRowsOf({ limit: 10, fields: "number", run: refused }),
    labelNamesWithPrefix: () => rows.labelNamesWithPrefix({ prefix: "x:", run: refused }), closedClaimedRowsOf: () => rows.closedClaimedRowsOf({ repo: repository, numbers: [1], claimLabel: "x", run: refused }),
    commentBodiesOfRow: () => rows.commentBodiesOfRow({ number: 1, run: refused }), recentlyClosedRowsOf: () => rows.recentlyClosedRowsOf({ limit: 10, run: refused }),
    closedRowsCarryingLabels: () => rows.closedRowsCarryingLabels({ names: ["x"], kind: "issues", run: refused }),
  };
}

function refusedWorkGateAnswersAreNull(rows: CodeHostRows, repository: string): void {
  expect(rows.rowStateAndNewestComment({ repo: repository, number: 1, run: refused }) === null && rows.tagExistsOn({ repo: repository, tag: "v1", run: refused }) === null && rows.newestCommentsOf({ repo: repository, numbers: [1], last: 1, run: refused }) === null,
    "a row's state and newest comment, a tag and a list of newest comments that could not be read are null: null is never 'no comment' or 'no tag'");
  const contexts = rows.readRequiredContexts({ run: refused });
  expect(contexts.contexts === null && isString(contexts.diagnosis) && contexts.diagnosis !== "", "the required checks that could not be read are null with the report of why: null is never 'nothing blocks'");
}

function wakeReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    titleAndCommentsOf: () => rows.titleAndCommentsOf({ repo: repository, number: 1, run: refused }), labelNamesOfRow: () => rows.labelNamesOfRow({ repo: repository, number: 1, run: refused }),
    rowStateOf: () => rows.rowStateOf({ number: 1, repo: repository, run: refused }), labelsBodyTitleOf: () => rows.labelsBodyTitleOf({ repo: repository, number: 1, run: refused }),
    lastLabelEventOf: () => rows.lastLabelEventOf({ number: 1, label: "x", run: refused }), markedCommentsOf: () => rows.markedCommentsOf({ number: 1, marker: "m", run: refused }),
    isPullQueued: () => rows.isPullQueued({ repo: repository, number: 1, run: refused }), pullStateWordOf: () => rows.pullStateWordOf({ repo: repository, number: 1, run: refused }),
    issueStateAndLabelsOf: () => rows.issueStateAndLabelsOf({ repo: repository, number: 1, run: refused }),
    firstCommentTimeStartingWith: () => rows.firstCommentTimeStartingWith({ repo: repository, number: 1, prefix: "p", pageSize: 10, run: refused }), readRestJson: () => rows.readRestJson({ args: ["x"], run: refused }),
  };
}

function filingReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    newestOpenRowsText: () => rows.newestOpenRowsText({ repo: repository, limit: 10, run: refused }), milestonesOf: () => rows.milestonesOf({ repo: repository, run: refused }), milestoneTitlesOf: () => rows.milestoneTitlesOf({ repo: repository, run: refused }),
    bodyTextOfRowIn: () => rows.bodyTextOfRowIn({ repo: repository, number: 1, run: refused }), milestoneTitleOfRow: () => rows.milestoneTitleOfRow({ repo: repository, number: 1, run: refused }),
    roadmapItemsOf: () => rows.roadmapItemsOf({ repo: repository, number: 1, field: "Roadmap", run: refused }), roadmapFieldOf: () => rows.roadmapFieldOf({ owner: "o", boardNumber: 1, field: "Roadmap", run: refused }),
  };
}

function refusedBlockerAndRunnerAnswers(rows: CodeHostRows, repository: string): void {
  expect(rows.blockerRowOf({ number: 1, repo: repository, run: refused }) === null, "a blocker that could not be read is null: an unreadable blocker is an unknown, never an umbrella");
  let seen = undefined as [string, string[]] | undefined;
  const answer = rows.argumentsRunOf((program, arguments_) => {
    seen = [program, arguments_];
    return "ok";
  })(["x", "y"]);
  expect(answer === "ok" && seen !== undefined && isString(seen[0]) && seen[0] !== "" && JSON.stringify(seen[1]) === '["x","y"]', "the runner made of a program runner must hand it the code host's program and the arguments, unchanged");
}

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

/**
 * A node of the open blockers list, as GitHub names one.
 * @param state the node's state, such as OPEN or CLOSED
 */
const node = (state: string) => ({ number: 4, state });

/** A refused read that answers a rejected promise. */
const refusedAsync = (): Promise<string> => Promise.reject(new Error("refused"));

/**
 * A timeline of a pull request that was queued, then removed for the given reason.
 * @param reason why the pull request was removed from the queue
 */
const queued = (reason: string) => ({ timelineItems: { nodes: [{ __typename: "AddedToMergeQueueEvent", createdAt: "t1" }, { __typename: "RemovedFromMergeQueueEvent", createdAt: "t2", reason }] } });

/**
 * That each async operation of the rows rejects when its run is refused: a call that could not be made is never done.
 * @param rows the rows under test
 * @param repository the repository the refused runs are asked about
 */
async function expectRefusedAsyncCallsReject(rows: CodeHostRows, repository: string): Promise<void> {
  const asks = Object.entries(refusedAsyncAsks(rows, repository));
  for (const [name, ask] of asks) {
    expect(await isRejected(ask), `${name} must reject when the run is refused: a call that could not be made is never done`);
  }
}

function refusedAsyncAsks(rows: CodeHostRows, repository: string): Record<string, RowsAsyncCall> {
  return {
    readRowAsync: () => rows.readRowAsync({ repo: repository, number: 1, run: refusedAsync }), commentOnRowAsync: () => rows.commentOnRowAsync({ repo: repository, number: 1, body: "b", run: refusedAsync }),
    removeLabelAsync: () => rows.removeLabelAsync({ repo: repository, number: 1, label: "x", run: refusedAsync }), addLabelAsync: () => rows.addLabelAsync({ repo: repository, number: 1, label: "x", run: refusedAsync }),
    issueCommentsAsync: () => rows.issueCommentsAsync({ repo: repository, number: 1, run: refusedAsync }), openPullChecksAsync: () => rows.openPullChecksAsync({ repo: repository, limit: 10, run: refusedAsync }),
    restGetAsync: () => rows.restGetAsync({ path: `repos/${repository}/issues/1`, run: refusedAsync }), pullReviewDecisionAsync: () => rows.pullReviewDecisionAsync({ repo: repository, number: 1, run: refusedAsync }),
    readRowsSinceAsync: () => rows.readRowsSinceAsync({ ask: { kind: "issues", states: ["OPEN"], orderBy: "CREATED_AT", repo: repository, select: "number", newest: 1 }, run: refusedAsync }),
  };
}

/** Whether `call` rejects: an operation that throws before it answers a promise is a rejection too. */
async function isRejected(call: RowsAsyncCall): Promise<boolean> {
  try {
    await call();
    return false;
  } catch {
    return true;
  }
}

function armedReasonRules(rows: CodeHostRows): void {
  expect(rows.armedReason({ merged: true, mergeQueueEntry: {} }) === "it is already merged" && rows.armedReason({ mergeQueueEntry: {} }) === "it is already queued to merge"
    && rows.armedReason({ autoMergeRequest: {} }) === "auto-merge is already enabled on it" && rows.armedReason({}) === null, "the most advanced armed state is named, and an unarmed one has no reason");
  expect(rows.settledReason("MERGED") === "it is already merged" && rows.settledReason("CLOSED") === "it is already closed" && rows.settledReason("OPEN") === null && rows.settledReason(null) === null,
    "only merged and closed leave nothing to arm; an unread state is not one");
}

function queueEjectionRules(rows: CodeHostRows): void {
  expect(rows.queueEjectionOf(queued("failed_checks"))?.ejected === true && rows.queueEjectionOf(queued("manual"))?.ejected === false, "only a removal for failed checks is an ejection");
  expect(rows.queueEjectionOf({ ...queued("failed_checks"), mergeQueueEntry: { state: "QUEUED" } })?.ejected === false, "a pull request in the queue now is not ejected, whatever the history says");
  expect(rows.queueEjectionOf({}) === null && rows.queueEjectionOf(null) === null, "an answer with no history is null, never 'not ejected'");
}
