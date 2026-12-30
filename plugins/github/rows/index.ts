import type { CodeHostRows } from "../../../src/plugins/contracts/code-host-rows.types.ts";
import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AnsweringRun, RunnerRequest } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import { githubTicketAdapter } from "./adapter.ts";
import { OPEN_ITEMS_QUERY } from "./adapter/open-items.ts";
import { TRACKER } from "./adapter/tracker.ts";
import { boardRows } from "./board-rows.ts";
import { checkRunsOfHead, failedLogOfRun, headOfChange, jobsOfRun, redRunOfHead, rerunFailedJobsOf, stateOfRow, workflowRunsOf } from "./ci-reads.ts";
import { classesRowsOf } from "./classes/classes-rows.ts";
import { addedFilesTextOf, branchRefTextOf, defaultBranchFileTextOf, fileAtTextOf, pullTextOf } from "./deliberate-refusal-reads.ts";
import { closedClaimedRowsOf, closedRowsCarryingLabels } from "./gate/gate-closed-reads.ts";
import { closedPullsPage, commentActivityOf, incidentItemOf, issueEventsPage, labeledEventTimesOf, newestCommentsOf, newestLabellerOf, recentlyClosedRowsOf, rowBodyOf, rowForPromotion, rowStateAndNewestComment, rowTimelineOf, tagExistsOn, unlabeledEventsOf, waitRefOf } from "./gate/gate-row-reads.ts";
import { addLabelToRow, addLabelToRowByApi, addRowToProject, commentBodiesOfRow, commentOnRow, ensureLabel, fileLabelledRow, markPullReady, removeLabelFromRow, setProjectStatus, setRowBody } from "./gate/gate-row-writes.ts";
import { dequeuePullRequestOf, mergeGroupRunCountOf, queueEntriesOf } from "./gate/queue-entry-reads.ts";
import { queueRowsOf } from "./gate/queue-rows.ts";
import type { RowsHelpersOf, RowsRunners } from "./index.types.ts";
import { messagingRows } from "./messaging-rows.ts";
import { miscRowsOf } from "./misc-rows.ts";
import { outsideArmListArguments, readyPullRequest } from "./outside-arm-calls.ts";
import { ensureTriageLabel } from "./outside-idle-writes.ts";
import { plumbingRowsOf } from "./plumbing-rows.ts";
import { conditionalGetArguments, pullViewArguments } from "./pool-probes/conditional-reads.ts";
import { CORE_POOL_PROBE } from "./pool-probes/core-pool-probe.ts";
import { GRAPHQL_POOL_PROBE } from "./pool-probes/graphql-pool-probe.ts";
import { approvalFactsOf, latestApprovals } from "./pulls/approval-reads.ts";
import { createRow, editComment, keyedCommentsOf, mergedWindowOf, openPullsOf as openPullFieldsOf, postRowComment, reviewsOf } from "./pulls/approved-unqueued-reads.ts";
import { armedFromApi, armedNodeOf, armedQueryArguments, armedReason, ejectionQueryArguments, queueEjectionOf, readQueueEjection } from "./pulls/armed-state.ts";
import { addLabelsToPull, armedReasonOf, armMergeOf, armPullAuto, commentOnPull, dequeueByHandCommand, jumpToFront, labelsOfRow, openBlockersOf, openBlockersOfRow, pullStateOf, readPullComments, readPullForArming, readQueueSeat, settledReason, trunkRunsPage } from "./pulls/arming.ts";
import { disableAutoMergeOf, readDisarmSeat } from "./pulls/auto-merge-disarm.ts";
import { commitShasOf, compareDiffOf, mainTipOf, newestMergedPulls, openPullListArguments, pullFileNamesOf, pullsOfBranch } from "./pulls/gate-pull-reads.ts";
import { actionsJobOf, checkRunSummariesAt, failingCheckNamesAt, jobsOfMergeGroupRun, mergeGroupRunsOf } from "./pulls/gate-pull-reads/check-and-job-reads.ts";
import { readRequiredContexts } from "./pulls/gate-pull-reads/required-contexts.ts";
import { labelNamesWithPrefix, openRowsOf } from "./pulls/gate-pull-reads/rows-and-labels.ts";
import { behindByOf, checkRunsOfCommit, closingIssuesOf, compareWithMain, deleteBranchOf, mainTipDateOf, mergeQueuedPull, openPullsForQueue, openPullsOfBranch, pullForCiGate, pullForGuard, pullOutcomeOf, recentClosesPrsOf, requiredContextsOf } from "./pulls/merge-guard-reads.ts";
import { readOpenPullHeads } from "./pulls/open-pull-heads.ts";
import { openPullsOf as openPullBodiesOf } from "./pulls/open-pulls.ts";
import { pullRequestFieldsOf } from "./pulls/pull-request-fields.ts";
import { pullworkRowsOf } from "./pulls/pullwork-rows.ts";
import { auditRowsOf } from "./reports/audit-rows.ts";
import { briefChairmanOnPull } from "./reports/chairman-brief.ts";
import { doraRows } from "./reports/dora-rows.ts";
import { healthRows } from "./reports/health-rows.ts";
import { openIncidentsOf } from "./reports/open-incidents.ts";
import { readoutsRowsOf } from "./reports/readouts-rows.ts";
import { closedIncidentsOf, closeIncident, createIncident, jobLogOf } from "./reports/release-incidents.ts";
import { commentOnRowByInput, conditionalGetOf, traceRows } from "./reports/trace-rows.ts";
import { boardFiledRow } from "./row-lifecycle/board-filed-row.ts";
import { claimRows } from "./row-lifecycle/claim-rows.ts";
import { closeRowWithComment } from "./row-lifecycle/close-row.ts";
import { closingRowsOf } from "./row-lifecycle/closing-rows.ts";
import { commentsSince } from "./row-lifecycle/comments-since.ts";
import { filingRows } from "./row-lifecycle/filing-rows.ts";
import { commentOnIssue } from "./row-lifecycle/issue-comment.ts";
import { boardItemOf, isIssueOnBoard, PROJECT_ITEMS_PAGE } from "./row-lifecycle/project-membership.ts";
import { forgetRefusedReads, isRowsByLabelRead, readClaimedRows, readRowsByLabel, readUnlessRefused } from "./row-lifecycle/rows-by-label.ts";
import { asListJson, foldPage, isSinceRead, parsePage, readMergedPullRequests, readRowsSince, readRowsSinceAsync, SINCE_PAGE_SIZE, sincePageArguments } from "./row-lifecycle/rows-since.ts";
import { rulesRows } from "./rules/rules-rows.ts";
import { testsFirstReadsOf } from "./rules/tests-first-reads.ts";
import { forkStateOf, isArmedPull, isMergedPull, openPullRequestsQueryArguments, readOpenPullNodes, readOutsideArmListed, readSweepFacts } from "./sweep-reads.ts";
import { wakeRows, wakeRunnersOf } from "./wake-rows.ts";
import { withOwnRun } from "./with-own-run.ts";

/** The reads and writes of pull requests, checks, comments, incidents and the merge queue, which read nothing of core's. */
const pullRequestRows = {
  latestApprovals, keyedCommentsOf, postRowComment, createRow, editComment, reviewsOf, mergedWindowOf, openPullFieldsOf, briefChairmanOnPull,
  headOfChange, checkRunsOfHead, workflowRunsOf, jobsOfRun, failedLogOfRun, stateOfRow, redRunOfHead, rerunFailedJobsOf, closeRowWithComment, commentsSince, conditionalGetArgs: conditionalGetArguments, pullViewArgs: pullViewArguments,
  pullTextOf, branchRefTextOf, addedFilesTextOf, fileAtTextOf, defaultBranchFileTextOf, commentOnIssue, openIncidentsOf, readOpenPullHeads, openPullBodiesOf, outsideArmListArgs: outsideArmListArguments,
  ensureTriageLabel, pullRequestFieldsOf, queueEntriesOf, mergeGroupRunCountOf, jobLogOf, closedIncidentsOf, createIncident, closeIncident,
  isRowsByLabelRead, forgetRefusedReads, isSinceRead, parsePage, sincePageArguments: sincePageArguments, asListJson,
};

const NO_RUNNER: RowsRun = () => {
  throw new Error("this code host's rows were built with no runner of their own, so an operation whose caller hands none cannot run");
};

const NO_RUNNERS: RowsRunners = { own: NO_RUNNER, queue: NO_RUNNER };

const NO_BATCH = (): never => {
  throw new Error("this code host's rows were built with no runner of their own, so a batch of calls cannot run");
};

/** The reads and writes of the work gate (contract 1.9), which read nothing of core's: each takes the `run` the gate hands it. */
const gateRows = {
  unlabeledEventsOf, labeledEventTimesOf, newestLabellerOf, commentActivityOf, rowTimelineOf, waitRefOf, incidentItemOf, rowBodyOf, rowStateAndNewestComment, rowForPromotion, issueEventsPage, closedPullsPage, tagExistsOn, newestCommentsOf,
  commentOnRow, commentBodiesOfRow, addLabelToRow, removeLabelFromRow, setRowBody, ensureLabel, fileLabelledRow, addLabelToRowByApi, markPullReady, addRowToProject, setProjectStatus,
  readRequiredContexts, mainTipOf, pullsOfBranch, newestMergedPulls, openPullListArgs: openPullListArguments, pullFileNamesOf, commitShasOf, compareDiffOf, failingCheckNamesAt, checkRunSummariesAt, mergeGroupRunsOf, jobsOfMergeGroupRun, actionsJobOf, openRowsOf, labelNamesWithPrefix, closedClaimedRowsOf,
};

/**
 * The GitHub code host's `rows`. `helpers` is what core owns of row mode, asked when an operation needs it; `runners` are the plugin's own, for the operations whose caller hands none.
 * `helpers` is asked only when an operation needs it, since a host with no project declaration builds a code host that has never been asked for a row.
 */
export function createRows(helpers: RowsHelpersOf, runners: RowsRunners = NO_RUNNERS): CodeHostRows {
  return { ...projectRows(helpers), ...pullRequestRows, ...listRows(helpers), ...movedCallers(helpers, runners), ...gateRows, ...gateRowsOf(helpers, runners), ...wakeRows, ...wakeRunnersOf(runners), ...claimRows, ...filingRows, ...rulesRows, ...miscRowsOf(runners.own), ...policyRunners(runners), ...messagingRows, ...traceRows, ...healthRows, ...doraRows, ...boardRows, ...pullworkRowsOf(runners, helpers), ...auditRowsOf(runners, helpers), ...closingRowsOf(runners, helpers), ...classesRowsOf(runners, helpers), ...queueRowsOf(runners, helpers), ...readoutsRowsOf(runners, helpers), ...plumbingRowsOf(runners, helpers) };
}

/**
 * The runners for a caller that keeps its own policy, and the operations that start a program of their own (contract 1.11). Absent, a runner is refused as the others are.
 * @param runners the plugin's runners, with the policy runners among them when they are given
 */
function policyRunners(runners: RowsRunners): Pick<CodeHostRows, "command" | "runnerWith" | "asyncRunnerWith" | "commentOnRowByInput" | "conditionalGetOf"> {
  const answering = (request: RunnerRequest = {}): AnsweringRun => (runners.withAnswer ?? refuseRunnerWithPolicy)(request);
  return {
    command: "gh",
    runnerWith: (request = {}) => (runners.with ?? refuseRunnerWithPolicy)(request),
    asyncRunnerWith: (request = {}) => (runners.withAsync ?? refuseRunnerWithPolicy)(request),
    commentOnRowByInput: ({ repo, number, body, timeoutMs }) => commentOnRowByInput({ repo, number, body, run: answering({ timeoutMs, echo: false }) }),
    conditionalGetOf: ({ path, etag, maxBuffer }) => conditionalGetOf({ path, etag, run: answering({ maxBuffer, echo: false }) }),
  };
}

function refuseRunnerWithPolicy(): never {
  throw new Error("this code host's rows were built with no runner of their own, so a runner with a policy cannot be made");
}

/**
 * The gate's operations that read the tick's refusal memory (which reads GitHub's rate-limit answers, core's) and the gate's executor's process.
 * @param helpers what core owns of row mode, asked when an operation needs it
 * @param runners the plugin's runners
 * @param runners.gate the gate's executor's process, when the plugin gives one
 * @param runners.together the batch runner, when the plugin gives one
 */
function gateRowsOf(helpers: RowsHelpersOf, { gate = () => NO_RUNNER, together = NO_BATCH }: RowsRunners): Pick<CodeHostRows, "gateRun" | "runTogether" | "recentlyClosedRowsOf" | "closedRowsCarryingLabels"> {
  return {
    gateRun: gate,
    runTogether: together,
    recentlyClosedRowsOf: (request) => recentlyClosedRowsOf(request, helpers().pool),
    closedRowsCarryingLabels: (request) => closedRowsCarryingLabels(request, helpers().pool),
  };
}

/** The values of the rows, and the operations that read the project's declaration: what core hands over as `helpers`, asked when an operation needs it. */
function projectRows(helpers: RowsHelpersOf): Pick<CodeHostRows, "acts" | "tracker" | "sincePageSize" | "projectItemsPage" | "openItemsQuery" | "corePoolProbe" | "ticketAdapter" | "boardFiledRow" | "isIssueOnBoard" | "boardItemOf"> {
  return {
    acts: "through-run",
    tracker: TRACKER,
    sincePageSize: SINCE_PAGE_SIZE,
    projectItemsPage: PROJECT_ITEMS_PAGE,
    openItemsQuery: OPEN_ITEMS_QUERY,
    corePoolProbe: CORE_POOL_PROBE,
    ticketAdapter: (options) => githubTicketAdapter(options, helpers()),
    ...boardMembershipRows(helpers),
  };
}

function boardMembershipRows(helpers: RowsHelpersOf): Pick<CodeHostRows, "boardFiledRow" | "isIssueOnBoard" | "boardItemOf"> {
  return {
    boardFiledRow: (request) => boardFiledRow(request, helpers().homeTracker()),
    isIssueOnBoard: (issueNumber, { read, tracker }) => isIssueOnBoard(issueNumber, { read, tracker: tracker ?? helpers().homeTracker() }),
    boardItemOf,
  };
}

/**
 * The reads of rows by label and of windows of rows, which read GitHub's rate-limit answers and the claim label, and throw core's error for a window too long.
 * @param helpers what core owns of row mode, asked when an operation needs it
 */
function listRows(helpers: RowsHelpersOf): Pick<CodeHostRows, "readUnlessRefused" | "readRowsByLabel" | "readClaimedRows" | "foldPage" | "readRowsSince" | "readRowsSinceAsync" | "readMergedPullRequests"> {
  const sincing = () => ({ pool: helpers().pool, WindowCutShort: helpers().WindowCutShort });
  return {
    readUnlessRefused: (request) => readUnlessRefused({ ...request, pool: helpers().pool }),
    readRowsByLabel: (ask) => readRowsByLabel(ask, helpers().pool),
    readClaimedRows: (request) => readClaimedRows(request, { pool: helpers().pool, claimLabel: helpers().claimLabel }),
    foldPage: (request) => foldPage(request, helpers().WindowCutShort),
    readRowsSince: (request) => readRowsSince(request, sincing()),
    readRowsSinceAsync: (request) => readRowsSinceAsync(request, sincing()),
    readMergedPullRequests: (request) => readMergedPullRequests(request, sincing()),
  };
}

/**
 * The operations a moved caller reaches without a `run` of its own, and the 1.7 ones among them that took one.
 * @param helpers what core owns of row mode, asked when an operation needs it
 * @param runners the plugin's runners
 * @param runners.own `gh` as the process's own account
 * @param runners.queue `gh` run with the git environment variables taken off
 */
function movedCallers(helpers: RowsHelpersOf, { own, queue }: RowsRunners): Omit<CodeHostRows, keyof ReturnType<typeof projectRows> | keyof typeof pullRequestRows | keyof ReturnType<typeof listRows> | keyof typeof gateRows | keyof typeof wakeRows | keyof typeof claimRows | keyof typeof filingRows | keyof typeof rulesRows | keyof ReturnType<typeof miscRowsOf> | keyof ReturnType<typeof policyRunners> | keyof typeof messagingRows | keyof typeof traceRows | keyof typeof healthRows | keyof typeof doraRows | keyof typeof boardRows | keyof ReturnType<typeof pullworkRowsOf> | keyof ReturnType<typeof auditRowsOf> | keyof ReturnType<typeof closingRowsOf> | keyof ReturnType<typeof classesRowsOf> | keyof ReturnType<typeof queueRowsOf> | keyof ReturnType<typeof readoutsRowsOf> | keyof ReturnType<typeof plumbingRowsOf> | "gateRun" | "runTogether" | "ownRunWithin" | "recentlyClosedRowsOf" | "closedRowsCarryingLabels"> {
  return {
    ownRun: own, ...armingOperations(helpers, own), ...sweepAndGuardOperations(own), ...mergeAndDisarmOperations(own, queue),
  };
}

function armingOperations(helpers: RowsHelpersOf, own: RowsRun): Pick<CodeHostRows, "armedQueryArgs" | "armedFromApi" | "armedReason" | "ejectionQueryArgs" | "queueEjectionOf" | "openBlockersOf" | "settledReason" | "dequeueByHandCommand" | "openPullRequestsQueryArgs" | "armedNodeOf" | "armedReasonOf" | "readQueueEjection" | "openBlockersOfRow" | "labelsOfRow" | "readPullComments" | "commentOnPull" | "addLabelsToPull" | "readPullForArming" | "pullStateOf" | "armPullAuto" | "armMergeOf" | "trunkRunsPage" | "readQueueSeat" | "jumpToFront" | "graphqlPoolOf"> {
  return {
    armedQueryArgs: armedQueryArguments, armedFromApi, armedReason, ejectionQueryArgs: ejectionQueryArguments, queueEjectionOf, openBlockersOf, settledReason, dequeueByHandCommand, openPullRequestsQueryArgs: openPullRequestsQueryArguments,
    armedNodeOf: withOwnRun(armedNodeOf, own), armedReasonOf: withOwnRun(armedReasonOf, own), readQueueEjection: withOwnRun(readQueueEjection, own),
    openBlockersOfRow: withOwnRun(openBlockersOfRow, own), labelsOfRow: withOwnRun(labelsOfRow, own), readPullComments: withOwnRun(readPullComments, own), commentOnPull: withOwnRun(commentOnPull, own),
    addLabelsToPull: withOwnRun(addLabelsToPull, own), readPullForArming: withOwnRun(readPullForArming, own), pullStateOf: withOwnRun(pullStateOf, own), armPullAuto: withOwnRun(armPullAuto, own),
    armMergeOf: (request, seams) => armMergeOf({ ...request, run: request.run ?? own }, seams), trunkRunsPage: withOwnRun(trunkRunsPage, own),
    readQueueSeat: withOwnRun(readQueueSeat, own), jumpToFront: withOwnRun(jumpToFront, own),
    graphqlPoolOf: (run = own) => helpers().pool.fromResponse(helpers().pool.rawResponse(GRAPHQL_POOL_PROBE, run)),
  };
}

function sweepAndGuardOperations(own: RowsRun): Pick<CodeHostRows, "readOpenPullNodes" | "isMergedPull" | "isArmedPull" | "readSweepFacts" | "isCrossRepositoryPull" | "readOutsideArmListed" | "requiredContextsOf" | "checkRunsOfCommit" | "mainTipDateOf" | "behindByOf" | "closingIssuesOf" | "recentClosesPrsOf" | "pullForGuard" | "pullForCiGate" | "pullOutcomeOf" | "openPullsOfBranch"> {
  return {
    readOpenPullNodes: withOwnRun(readOpenPullNodes, own), isMergedPull: withOwnRun(isMergedPull, own), isArmedPull: withOwnRun(isArmedPull, own), readSweepFacts: withOwnRun(readSweepFacts, own),
    isCrossRepositoryPull: withOwnRun(forkStateOf, own), readOutsideArmListed: withOwnRun(readOutsideArmListed, own),
    requiredContextsOf: withOwnRun(requiredContextsOf, own), checkRunsOfCommit: withOwnRun(checkRunsOfCommit, own), mainTipDateOf: withOwnRun(mainTipDateOf, own), behindByOf: withOwnRun(behindByOf, own),
    closingIssuesOf: withOwnRun(closingIssuesOf, own), recentClosesPrsOf: withOwnRun(recentClosesPrsOf, own), pullForGuard: withOwnRun(pullForGuard, own), pullForCiGate: withOwnRun(pullForCiGate, own),
    pullOutcomeOf: withOwnRun(pullOutcomeOf, own), openPullsOfBranch: withOwnRun(openPullsOfBranch, own),
  };
}

function mergeAndDisarmOperations(own: RowsRun, queue: RowsRun): Pick<CodeHostRows, "openPullsForQueue" | "mergeQueuedPull" | "compareWithMain" | "deleteBranchOf" | "approvalFactsOf" | "readDisarmSeat" | "disableAutoMergeOf" | "readyPullRequest" | "dequeuePullRequestOf" | "testsFirstReadsOf"> {
  return {
    openPullsForQueue: (request = {}) => openPullsForQueue({ run: request.run ?? queue }), mergeQueuedPull: withOwnRun(mergeQueuedPull, queue), compareWithMain: withOwnRun(compareWithMain, queue), deleteBranchOf: withOwnRun(deleteBranchOf, queue),
    approvalFactsOf: (pull, run = own) => approvalFactsOf(pull, run), readDisarmSeat: withOwnRun(readDisarmSeat, own), disableAutoMergeOf: withOwnRun(disableAutoMergeOf, own), readyPullRequest: withOwnRun(readyPullRequest, own),
    dequeuePullRequestOf: withOwnRun(dequeuePullRequestOf, own), testsFirstReadsOf: (request, run = own) => testsFirstReadsOf(request, run),
  };
}
