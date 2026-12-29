// @ts-check
import { present } from "../../lib/present.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import type { ApprovalReview } from "../contracts/code-host-rows/record-shapes.types.ts";
import { ciOperations, emptyCi } from "./checks/code-host-ci.ts";
import { emptyGate, gateOperations } from "./checks/code-host-gate.ts";
import { emptyRules, rulesOperations } from "./checks/code-host-rules.ts";
import { emptyTail, tailOperations } from "./checks/code-host-tail.ts";
import type { Operation } from "./code-host-rows.types.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows-world/index.types.ts";
import { approvedUnqueuedOperations } from "./pulls/code-host-approved-unqueued.ts";
import { mergeOperations } from "./pulls/code-host-merge.ts";
import { emptyReports, reportOperations } from "./reports/code-host-reports.ts";
import { emptyFiling, filingOperations } from "./repository/code-host-filing.ts";
import { emptyMisc, miscOperations } from "./repository/code-host-misc.ts";
import { emptyWake, wakeOperations } from "./repository/code-host-wake.ts";
import { claimOperations, emptyClaim } from "./rows/code-host-claim.ts";
import { adapterOver, iso, rowOf } from "./rows/code-host-rows-port.ts";
import { asListJsonOf, claimedRowsOf, nodeOf, projected, sinceRows, withSelectedCommentsPage } from "./rows/code-host-rows-windows.ts";
export type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows-world/index.types.ts";

/**
 * A stand-in for an operation whose answer is GitHub's own shape: it throws, naming the operation. A core test cannot tell GitHub's answer from a seeded one, so a test that needs it runs against the GitHub plugin.
 * @param operation the name of the operation it stands in for
 */
const unmodeled = (operation: string) => (): never => {
  throw new Error(`the fake rows do not model ${operation}: its answer is GitHub's own, so a test that needs it runs against the GitHub plugin's rows`);
};

const pullOf = (world: FakeRowsWorld, number: number): FakeRowPull => {
  const pull = world.pulls.get(number);
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
};

/**
 * The fake's `rows`: the tracker and queue operations over `world`, and every operation whose answer is GitHub's own throwing by name.
 * The fake acts on its own state, so a core test seeds the world and says nothing of GitHub's own answers.
 * @param world the rows, pull requests and merge queue the operations act on
 */
export function createFakeRows(world: FakeRowsWorld = emptyRowsWorld()): CodeHostRows {
  const rows: CodeHostRows = {
    ...fixedAnswers(),
    ...recordOperations(world),
    ...workOperations(world),
    latestApprovals,
    ...unmodeledRunAnswers(),
    ...unmodeledTextAnswers(),
    ...approvedUnqueuedOperations(world),
  };
  return Object.fromEntries(Object.entries(rows).map(([name, member]) => [name, typeof member === "function" ? refusable(world, name, member) : member])) as unknown as CodeHostRows;
}

function fixedAnswers(): Pick<CodeHostRows, "acts" | "tracker" | "sincePageSize" | "projectItemsPage" | "openItemsQuery" | "corePoolProbe"> {
  return {
    acts: "on-its-own-state",
    tracker: "github",
    sincePageSize: 100,
    projectItemsPage: 100,
    openItemsQuery: "fake open items",
    corePoolProbe: ["fake", "pool"],
  };
}

function recordOperations(world: FakeRowsWorld) {
  return {
    ...trackerOperations(world),
    ...listOperations(world),
    ...pullOperations(world),
    ...mergeOperations(world),
    ...ciOperations(world),
    ...gateOperations(world),
  };
}

function workOperations(world: FakeRowsWorld) {
  return {
    ...wakeOperations(world),
    ...claimOperations(world),
    ...filingOperations(world),
    ...rulesOperations(world),
    ...miscOperations(world),
    ...reportOperations(world),
    ...tailOperations(world),
  };
}

function unmodeledRunAnswers(): Pick<CodeHostRows, "approvalFactsOf" | "redRunOfHead" | "rerunFailedJobsOf" | "jobLogOf" | "testsFirstReadsOf"> {
  return {
    approvalFactsOf: unmodeled("approvalFactsOf"),
    redRunOfHead: unmodeled("redRunOfHead"),
    rerunFailedJobsOf: unmodeled("rerunFailedJobsOf"),
    jobLogOf: unmodeled("jobLogOf"),
    testsFirstReadsOf: unmodeled("testsFirstReadsOf"),
  };
}

function unmodeledTextAnswers(): Pick<CodeHostRows, "pullTextOf" | "branchRefTextOf" | "addedFilesTextOf" | "fileAtTextOf" | "defaultBranchFileTextOf"> {
  return {
    pullTextOf: unmodeled("pullTextOf"),
    branchRefTextOf: unmodeled("branchRefTextOf"),
    addedFilesTextOf: unmodeled("addedFilesTextOf"),
    fileAtTextOf: unmodeled("fileAtTextOf"),
    defaultBranchFileTextOf: unmodeled("defaultBranchFileTextOf"),
  };
}

/**
 * An operation that throws the error the world names for it, if any, and otherwise does what it does.
 * @param world the world whose failures are checked
 * @param name the operation's name in the world's failures
 * @param operation the operation to call when nothing is refused
 */
function refusable<Given extends unknown[], Answer>(world: FakeRowsWorld, name: string, operation: Operation<Given, Answer>): Operation<Given, Answer> {
  return (...arguments_) => {
    const failure = world.failures.get(name);
    if (failure !== undefined) throw failure;
    return operation(...arguments_);
  };
}

/**
 * The operations on pull requests and the merge queue.
 * @param world the world whose pull requests and merge queue the operations read and write
 */
function pullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullFieldsOf" | "readDisarmSeat" | "disableAutoMergeOf" | "briefChairmanOnPull" | "readOpenPullHeads" | "openPullBodiesOf" | "outsideArmListArgs"
  | "readyPullRequest" | "pullRequestFieldsOf" | "queueEntriesOf" | "mergeGroupRunCountOf" | "dequeuePullRequestOf" | "conditionalGetArgs" | "pullViewArgs"> {
  return {
    ...pullReadOperations(world),
    ...pullListOperations(world),
    ...pullWriteOperations(world),
    ...pullArgumentOperations(),
    ...queueEntriesOperation(world),
    ...mergeGroupOperation(world),
    ...dequeueOperation(world),
  };
}

function pullReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullFieldsOf" | "readDisarmSeat" | "pullRequestFieldsOf" | "openPullBodiesOf"> {
  return {
    openPullFieldsOf: ({ fields }) => unmergedPulls(world).map((pull) => projected(pull, fields)),
    readDisarmSeat: ({ number }) => {
      const pull = pullOf(world, Number(number));
      return { id: `PR_fake_${pull.number}`, merged: pull.merged, armed: pull.armed, queued: !(Error.isError(world.queue.entries)) && world.queue.entries.some((entry) => entry.pull === pull.number) };
    },
    pullRequestFieldsOf: ({ number, fields }) => (world.pulls.has(Number(number)) ? projected(pullOf(world, Number(number)), fields) : null),
    openPullBodiesOf: () => unmergedPulls(world).map(({ number, body }) => ({ number, body })),
  };
}

function unmergedPulls(world: FakeRowsWorld): FakeRowPull[] {
  return world.pulls.values().filter((pull) => !pull.merged).toArray();
}

function pullListOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readOpenPullHeads"> {
  return {
    readOpenPullHeads: (_repository, _run, limit) => {
      if (world.unreadOpenPulls !== undefined) return { read: false, reason: world.unreadOpenPulls };
      const pulls = unmergedPulls(world);
      if (pulls.length >= limit) return { read: false, reason: `there are ${limit} or more open pull requests, the listing limit` };
      return { read: true, pulls: pulls.map((pull) => ({ number: pull.number, url: `https://github.com/fake/pull/${pull.number}`, headRefName: pull.headRefName, labels: [...pull.labels] })) };
    },
  };
}

function pullWriteOperations(world: FakeRowsWorld): Pick<CodeHostRows, "disableAutoMergeOf" | "briefChairmanOnPull" | "readyPullRequest"> {
  return {
    disableAutoMergeOf: ({ number }) => { pullOf(world, Number(number)).armed = false; },
    briefChairmanOnPull: ({ number, label, body }) => {
      const pull = pullOf(world, number);
      pull.labels.push(label);
      pull.comments.push(body);
    },
    readyPullRequest: ({ number, undo = false }) => { world.calls.push(`readyPullRequest #${number}${undo ? " undo" : ""}`); pullOf(world, number).isDraft = undo; },
  };
}

function pullArgumentOperations(): Pick<CodeHostRows, "outsideArmListArgs" | "conditionalGetArgs" | "pullViewArgs"> {
  return {
    outsideArmListArgs: (repository, limit) => ["fake-open-pulls", repository, String(limit)],
    conditionalGetArgs: (path, etag) => ["fake-get", path, etag ?? ""],
    pullViewArgs: (number, fields) => ["fake-pull-view", String(number), fields],
  };
}

function queueEntriesOperation(world: FakeRowsWorld): Pick<CodeHostRows, "queueEntriesOf"> {
  return {
    queueEntriesOf: () => {
      world.calls.push("queueEntriesOf");
      if (Error.isError(world.queue.entries)) throw world.queue.entries;
      return [...world.queue.entries];
    },
  };
}

function mergeGroupOperation(world: FakeRowsWorld): Pick<CodeHostRows, "mergeGroupRunCountOf"> {
  return {
    mergeGroupRunCountOf: ({ sha }) => {
      world.calls.push(`mergeGroupRunCountOf ${sha}`);
      const runs = world.queue.runs.get(sha) ?? 1;
      if (Error.isError(runs)) throw runs;
      return runs;
    },
  };
}

function dequeueOperation(world: FakeRowsWorld): Pick<CodeHostRows, "dequeuePullRequestOf"> {
  return {
    dequeuePullRequestOf: ({ pullId }) => {
      world.calls.push(`dequeuePullRequestOf ${pullId}`);
      world.queue.onDequeue?.();
      world.queue.dequeued.push(pullId);
      if (world.queue.dequeueRefusal !== null) throw new Error(world.queue.dequeueRefusal);
    },
  };
}

/**
 * The reads of rows by label and of windows of rows and pull requests.
 * @param world the world the reads read from
 */
function listOperations(world: FakeRowsWorld): Pick<CodeHostRows, "forgetRefusedReads" | "isRowsByLabelRead" | "readUnlessRefused" | "readRowsByLabel" | "readClaimedRows" | "sincePageArguments" | "isSinceRead" | "parsePage"
  | "foldPage" | "readRowsSince" | "readRowsSinceAsync" | "asListJson" | "readMergedPullRequests"> {
  return {
    ...labelReadOperations(world),
    ...claimedPageOperations(world),
    ...pageParseOperations(),
    ...windowReadOperations(world),
  };
}

function labelReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "forgetRefusedReads" | "isRowsByLabelRead" | "readUnlessRefused" | "readRowsByLabel"> {
  return {
    forgetRefusedReads: () => undefined,
    isRowsByLabelRead: (arguments_) => arguments_[0] === "fake-rows-by-label",
    readUnlessRefused: ({ read }) => read(),
    readRowsByLabel: ({ label, state, newest, select }) => {
      const rows = world.rows.values().filter((row) => row.state === state && row.labels.includes(label)).toArray().toSorted((a, b) => b.number - a.number);
      return (newest === undefined ? rows : rows.slice(0, newest)).map((row) => withSelectedCommentsPage(nodeOf(row), row, select));
    },
  };
}

function claimedPageOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readClaimedRows" | "sincePageArguments" | "isSinceRead" | "foldPage"> {
  return {
    readClaimedRows: ({ repo }) => claimedRowsOf(world, repo).filter((row) => row.state === "OPEN" && row.labels.includes("in-progress")).map((row) => ({ number: row.number, body: row.body,
      labels: row.labels.map((name) => ({ name })), blockedBy: { nodes: row.blockedBy.map((number) => ({ number })) } })),
    sincePageArguments: (ask, after) => ["fake-since-page", JSON.stringify({ ask, after })],
    isSinceRead: (arguments_) => arguments_[0] === "fake-since-page",
    foldPage: unmodeled("foldPage"),
  };
}

function pageParseOperations(): Pick<CodeHostRows, "parsePage" | "asListJson"> {
  return {
    parsePage: (raw) => {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed?.nodes)) throw new TypeError("the page is not a connection");
      return { nodes: parsed.nodes, hasNextPage: parsed.hasNextPage === true, endCursor: parsed.endCursor ?? null };
    },
    asListJson: asListJsonOf,
  };
}

function windowReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readRowsSince" | "readRowsSinceAsync" | "readMergedPullRequests"> {
  return {
    readRowsSince: ({ ask }) => sinceRows(world, ask),
    readRowsSinceAsync: async ({ ask }) => sinceRows(world, ask).map((node) => ({ number: node.number, ...asListJsonOf(node) })),
    readMergedPullRequests: ({ window }) => {
      const merged = world.pulls.values().filter((pull) => pull.merged && pull.mergedAt !== null).toArray();
      const kept = "newest" in window ? merged.slice(0, window.newest) : merged.filter((pull) => Date.parse(present(pull.mergedAt, "the merge time of the pull in the window")) >= Date.parse(window.since));
      return kept.map((pull) => ({ ...projected(pull, "number,body,headRefName,labels"), mergedAt: pull.mergedAt }));
    },
  };
}

/**
 * The operations that read and write rows, comments, incidents and the board.
 * @param world the world the operations read and write
 */
function trackerOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ticketAdapter" | "keyedCommentsOf" | "postRowComment" | "createRow" | "editComment" | "closeRowWithComment" | "commentsSince" | "commentOnIssue"
  | "ensureTriageLabel" | "isIssueOnBoard" | "boardItemOf" | "boardFiledRow" | "openIncidentsOf" | "closedIncidentsOf" | "createIncident" | "closeIncident"> {
  return {
    ...rowAndCommentOperations(world),
    ...boardAndIncidentOperations(world),
  };
}

function rowAndCommentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ticketAdapter" | "keyedCommentsOf" | "postRowComment" | "createRow" | "editComment" | "closeRowWithComment" | "commentsSince" | "commentOnIssue"> {
  return {
    ticketAdapter: ({ scope }) => adapterOver(world, scope),
    keyedCommentsOf: ({ row, marker, since }) => rowOf(world, row).comments.filter((c) => c.body.startsWith(marker) && Date.parse(c.createdAt) >= Date.parse(since)).map(({ id, body }) => ({ id, body })),
    postRowComment: postRowCommentOf(world),
    createRow: createRowOf(world),
    editComment: editCommentOf(world),
    closeRowWithComment: ({ row, comment: text }) => closeWith(world, row, text),
    commentsSince: commentsSinceOf(world),
    commentOnIssue: commentOnIssueOf(world),
  };
}

function boardAndIncidentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ensureTriageLabel" | "isIssueOnBoard" | "boardItemOf" | "boardFiledRow" | "openIncidentsOf" | "closedIncidentsOf" | "createIncident" | "closeIncident"> {
  return {
    ensureTriageLabel: ({ label }) => { if (!world.labelsCreated.includes(label)) world.labelsCreated.push(label); },
    isIssueOnBoard: (number) => rowOf(world, number).onBoard,
    boardItemOf: (number) => (rowOf(world, number).onBoard ? { project: { number: 1 }, fieldValueByName: { name: rowOf(world, number).boardStatus ?? undefined } } : undefined),
    boardFiledRow: boardFiledRowOf(world),
    openIncidentsOf: () => incidentsOf(world, "OPEN").map((row) => ({ number: row.number, title: row.title, createdAt: row.createdAt, body: row.body })),
    closedIncidentsOf: () => incidentsOf(world, "CLOSED").map((row) => ({ number: row.number, body: row.body })),
    createIncident: (_tracker, { title, body }) => { const row = fakeRow(world, world.nextNumber, { title, body, labels: ["incident"] }); world.rows.set(world.takeNumber(), row); },
    closeIncident: (_tracker, { number, comment }) => closeWith(world, number, comment),
  };
}

function postRowCommentOf(world: FakeRowsWorld): CodeHostRows["postRowComment"] {
  return ({ repo, row, body }) => {
    const foreign = repo === world.repo ? undefined : world.foreignRows.get(`${repo}#${row}`);
    if (foreign === undefined) commentOnRow(world, row, body);
    else foreign.comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
  };
}

function createRowOf(world: FakeRowsWorld): CodeHostRows["createRow"] {
  return ({ title, labels, body }) => {
    const number = world.takeNumber();
    world.rows.set(number, fakeRow(world, number, { title, labels: [...labels], body }));
    return number;
  };
}

function editCommentOf(world: FakeRowsWorld): CodeHostRows["editComment"] {
  return ({ repo, id, body }) => {
    const refused = world.failures.get(`editComment ${repo}`);
    if (refused !== undefined) throw refused;
    const found = world.rows.values().flatMap((row) => row.comments).find((c) => c.id === id);
    if (found === undefined) throw new Error(`the fake holds no comment ${id}`);
    found.body = body;
  };
}

function commentsSinceOf(world: FakeRowsWorld): CodeHostRows["commentsSince"] {
  return ({ repo, since }) => {
    world.calls.push(`commentsSince ${repo}`);
    if (world.failures.has(`commentsSince ${repo}`)) return null;
    return world.rows.values().flatMap((row) => row.comments.filter((c) => Date.parse(c.createdAt) >= since).map((c) => ({ body: c.body, created_at: c.createdAt, issue_url: `https://api.github.com/repos/${world.repo}/issues/${row.number}` }))).toArray();
  };
}

function commentOnIssueOf(world: FakeRowsWorld): CodeHostRows["commentOnIssue"] {
  return ({ repo, issue, body }) => {
    const foreign = repo === world.repo ? undefined : world.foreignRows.get(`${repo}#${issue}`);
    if (foreign === undefined) commentOnRow(world, Number(issue), body);
    else foreign.comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
  };
}

function boardFiledRowOf(world: FakeRowsWorld): CodeHostRows["boardFiledRow"] {
  return ({ number, status, labels }) => {
    const row = rowOf(world, number);
    row.onBoard = true;
    row.boardStatus = status;
    row.labels.push(...labels.filter((label) => !row.labels.includes(label)));
  };
}

function commentOnRow(world: FakeRowsWorld, number: number, body: string): void {
  rowOf(world, number).comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
}

/**
 * A row with nothing on it, open, created now.
 * @param world the world whose clock stamps the row
 * @param number the row's number
 * @param over the fields that replace the defaults
 */
export function fakeRow(world: FakeRowsWorld, number: number, over: Partial<FakeRow> = {}): FakeRow {
  return { number, title: `Row ${number}`, body: "", state: "OPEN", labels: [], createdAt: iso(world), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null, ...over };
}

/**
 * Closes a row with a last comment.
 * @param world the world the row is in
 * @param number the row to close
 * @param text the last comment the row gets
 */
function closeWith(world: FakeRowsWorld, number: number, text: string): void {
  const row = rowOf(world, number);
  row.comments.push({ id: world.takeCommentId(), body: text, createdAt: iso(world) });
  row.state = "CLOSED";
  row.closedAt = iso(world);
}

function incidentsOf(world: FakeRowsWorld, state: "OPEN" | "CLOSED") {
  return world.rows.values().filter((row) => row.state === state && row.labels.includes("incident")).toArray();
}

/**
 * The latest opinion of each reviewer, approvals only.
 * @param reviews every review the pull request has, in any order
 */
function latestApprovals(reviews: ApprovalReview[]): ApprovalReview[] {
  const opinions = reviews.filter((r) => ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)).toSorted((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  const latest = new Map<string, ApprovalReview>();
  for (const review of opinions) latest.set(review.reviewer, review);
  return latest.values().filter((r) => r.state === "APPROVED").toArray();
}

export function emptyRowsWorld(repository: string = "fake/tracker"): FakeRowsWorld {
  const world: FakeRowsWorld = { repo: repository, rows: new Map(), pulls: new Map(), queue: { entries: [], runs: new Map(), dequeueRefusal: null, dequeued: [], onDequeue: null }, labelsCreated: [], calls: [], budget: null, failures: new Map(), foreignRows: new Map(), trunkRuns: [], ci: emptyCi(), requiredContexts: [], mainTip: null, pool: null, compare: new Map(), deletedBranches: [], jumpRefusal: null, gate: emptyGate(), wake: emptyWake(), claim: emptyClaim(), filing: emptyFiling(), rules: emptyRules(), misc: emptyMisc(), reports: emptyReports(), tail: emptyTail(), nextNumber: 1, nextCommentId: 1,
    takeNumber: () => world.nextNumber++,
    takeCommentId: () => world.nextCommentId++,
    queueAtFront(entry) {
      const { entries } = world.queue;
      if (Error.isError(entries)) throw entries;
      world.queue.entries = [entry, ...entries.map((queued) => ({ ...queued, position: queued.position + 1 }))];
    },
    now: Date.now };
  return world;
}
