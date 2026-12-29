/** That the optional `rows` group holds every operation row mode asks of the code host (contracts 1.10 and 1.11). */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { withRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { TAIL_OPERATIONS } from "../../rows-tail.ts";
import { expect, hasFunctions, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";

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

export const OPERATION_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "the rows are the operations row mode asks of the code host": withRows("row mode's operations are not asked", ({ rows }) => {
    expect(hasFunctions(rows, ROWS_OPERATIONS), `rows is an object with ${ROWS_OPERATIONS.join(", ")} functions`);
    expect(rows.acts === "through-run" || rows.acts === "on-its-own-state", "rows.acts must be through-run or on-its-own-state");
    expect(isString(rows.tracker) && rows.tracker !== "" && isString(rows.openItemsQuery) && rows.openItemsQuery !== "", "rows.tracker and rows.openItemsQuery must be text");
    expect(Number.isSafeInteger(rows.sincePageSize) && rows.sincePageSize > 0 && Number.isSafeInteger(rows.projectItemsPage) && rows.projectItemsPage > 0, "rows.sincePageSize and rows.projectItemsPage must be whole numbers above 0");
    expect(Array.isArray(rows.corePoolProbe) && rows.corePoolProbe.every(isString), "rows.corePoolProbe must be a list of arguments");
    expect(isString(rows.command) && rows.command !== "", "rows.command must be the name of the program the code host starts");
  }),
};
