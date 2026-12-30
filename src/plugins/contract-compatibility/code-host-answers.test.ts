import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { CodeHost } from "../contracts/code-host.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import { hasFeatures } from "../has-features.ts";
import { receivingCodeHost } from "./code-host-answers.ts";

const PULL = "https://github.com/o/r/pull/1";

/** A host of code host contract 5.11, which answers `null` where 5.12 names a word or leaves the field out. */
const olderHost = (): CodeHost => ({
  readPullFeedback: async () => ({ head: null, reviewDecision: null, failedAt: null, verdictAtHead: null, commentReviewAtHead: null, bodyEditedAt: null }),
  readPullRecord: async () => ({ mergedAt: null, queueRemoval: null, holdEvents: [{ __typename: "ConvertToDraftEvent", actor: null, commit: null }] }),
  readCiRun: async () => ({ conclusion: null, startedAt: null, jobList: [{ name: "lint", conclusion: null, queuedAt: null, completedAt: null, createdAt: null }] }),
}) as unknown as CodeHost;

test("5.12: a 5.11 host's null verdict and edit time are the words `none` and `never`, a review comment it has none of is left out, and every other null stays", async () => {
  const feedback = await receivingCodeHost(olderHost()).readPullFeedback(PULL, "me");
  assert.deepEqual(feedback, { head: null, reviewDecision: null, failedAt: null, verdictAtHead: "none", bodyEditedAt: "never" });
});

test("5.12: a host that does not say the verdict or the edit time still does not say them", async () => {
  const silent = { readPullFeedback: async () => ({ head: "h" }) } as unknown as CodeHost;
  assert.deepEqual(await receivingCodeHost(silent).readPullFeedback(PULL, "me"), { head: "h" });
});

test("5.12: a 5.11 host's record and CI run are read with the fields it gave as null left out", async () => {
  const host = receivingCodeHost(olderHost());
  assert.ok(hasFeatures(host, "readPullRecord", "readCiRun"));
  assert.deepEqual(await host.readPullRecord(PULL), { mergedAt: null, holdEvents: [{ __typename: "ConvertToDraftEvent" }] });
  assert.deepEqual(await host.readCiRun("o/r", 1), { conclusion: null, jobList: [{ name: "lint", conclusion: null, queuedAt: null }] });
});

test("5.12: a read that could not ask is null still, an operation a host lacks stays absent, and one host is received as one object", async () => {
  const refusing = { readPullFeedback: async () => null } as unknown as CodeHost;
  const received = receivingCodeHost(refusing);
  assert.equal(await received.readPullFeedback(PULL, "me"), null);
  assert.deepEqual([received.readPullRecord, received.readCiRun], [undefined, undefined]);
  assert.equal(receivingCodeHost(refusing), received);
});

test("5.12: a host built from a class is received with its methods still its own", async () => {
  const host = receivingCodeHost(new ClassHost() as unknown as CodeHost);
  assert.ok(hasFeatures(host, "readPullMerge"));
  assert.deepEqual([await host.readPullFeedback(PULL, "me"), await host.readPullMerge(PULL)], [{ verdictAtHead: "none" }, "kept"]);
});

/** A host whose methods are a class's and reach a private field. */
class ClassHost {
  readonly #kept = "kept";

  async readPullFeedback() {
    return this.#kept.length === 0 ? null : { verdictAtHead: null };
  }

  async readPullMerge() {
    return this.#kept;
  }
}

const RUN = () => "";
const ASYNC_RUN = async () => "";
const ROW = { number: 1, closedAt: null, mergedAt: null, author: null, mergeCommit: null, stateReason: null, reviewDecision: null, body: "b",
  comments: [{ body: "c", author: null }], statusCheckRollup: [{ name: "gate", conclusion: null, completedAt: null, detailsUrl: null }] };
const RECEIVED_ROW = { number: 1, body: "b", comments: [{ body: "c" }], statusCheckRollup: [{ name: "gate" }] };
const NODES = { number: 1, comments: { nodes: [{ author: null }] } };

/** A host of a plugin built before the row contracts named their fields: every "nothing" is the `null` GitHub gave. */
const olderRows = (): CodeHostRows => present(receivingCodeHost({
  rows: {
    readRowsByLabel: () => [ROW, NODES], readRowsSince: () => [ROW], readMergedPullRequests: () => [ROW], rowsListedIn: () => [ROW], pullsListedIn: () => [ROW], pullsListedForStop: () => [ROW], openRowsOf: () => [ROW],
    parsePage: () => ({ nodes: [ROW], hasNextPage: false, endCursor: null }), pullRequestFieldsOf: () => ROW, titleAndCommentsOf: () => ({ title: "t", comments: ROW.comments }),
    releaseJobsOf: () => [{ name: "j", conclusion: null }], releasesOf: () => [{ tag_name: "v1", body: null }], newestCommentsOf: () => new Map([[1, ROW.comments]]),
    roadmapFactsOf: () => ({ r1: { number: 1, parent: { number: 2, parent: null } } }),
    readRowsSinceAsync: async () => [ROW], openPullChecksAsync: async () => [ROW], issueCommentsAsync: async () => ROW.comments, sharedFailureRowsOf: () => [{ number: 1, closedAt: null }],
  },
} as unknown as CodeHost).rows, "the received host's rows");

const asked = { repo: "o/r", number: 1, run: RUN, limit: 1, fields: "number", state: "open" as const };

for (const operation of ["rowsListedIn", "pullsListedIn", "pullsListedForStop", "openRowsOf", "readRowsByLabel", "readRowsSince", "readMergedPullRequests"] as const) {
  test(`an older plugin's ${operation}: a row's nulls, its comments' and its checks' are fields left out`, () => {
    const read = Reflect.apply(Reflect.get(olderRows(), operation), undefined, [asked]) as unknown[];
    assert.deepEqual(read[0], RECEIVED_ROW);
  });
}

test("an older plugin's row read with comments as a connection has them left out too", () => {
  assert.deepEqual(olderRows().readRowsByLabel({ label: "x", state: "OPEN", select: "number", run: RUN })[1], { number: 1, comments: { nodes: [{}] } });
});

test("an older plugin's parsePage: its nodes are received, and the cursor, which the page always carries, stays null", () => {
  const page = olderRows().parsePage("", { kind: "issues", states: ["OPEN"], orderBy: "CREATED_AT", repo: "o/r", select: "number", newest: 1 });
  assert.deepEqual(page, { nodes: [RECEIVED_ROW], hasNextPage: false, endCursor: null });
});

test("an older plugin's pullRequestFieldsOf and titleAndCommentsOf are received", () => {
  assert.deepEqual(olderRows().pullRequestFieldsOf(asked), RECEIVED_ROW);
  assert.deepEqual(olderRows().titleAndCommentsOf(asked), { title: "t", comments: [{ body: "c" }] });
});

test("an older plugin's releaseJobsOf, newestCommentsOf and roadmapFactsOf are received", () => {
  const rows = olderRows();
  assert.deepEqual(rows.releaseJobsOf({ repo: "o/r", runId: 1, window: 1, shape: "named", run: RUN }), [{ name: "j" }]);
  assert.deepEqual(rows.newestCommentsOf({ repo: "o/r", numbers: [1], last: 1, run: RUN }), new Map([[1, [{ body: "c" }]]]));
  assert.deepEqual(rows.roadmapFactsOf({ repo: "o/r", numbers: [1], run: RUN }), { r1: { number: 1, parent: { number: 2 } } });
});

test("an older plugin's readRowsSinceAsync, openPullChecksAsync and issueCommentsAsync are received", async () => {
  const rows = olderRows();
  const ask = { kind: "issues" as const, states: ["OPEN" as const], orderBy: "CREATED_AT" as const, repo: "o/r", select: "number", newest: 1 };
  assert.deepEqual(await rows.readRowsSinceAsync({ ask, run: ASYNC_RUN }), [RECEIVED_ROW]);
  assert.deepEqual(await rows.openPullChecksAsync({ repo: "o/r", limit: 1, run: ASYNC_RUN }), [RECEIVED_ROW]);
  assert.deepEqual(await rows.issueCommentsAsync({ repo: "o/r", number: 1, run: ASYNC_RUN }), [{ body: "c" }]);
});

test("an older plugin's review state, read and peeked, has no null author and no null decision", async () => {
  const state = { head: "h", view: { number: 1, author: null, mergedAt: null, reviews: [{ author: null, state: "APPROVED" }] } };
  const host = receivingCodeHost({ readReviewState: async () => state, peekReviewState: () => state } as unknown as CodeHost);
  const received = { head: "h", view: { number: 1, reviews: [{ state: "APPROVED" }] } };
  assert.deepEqual([await host.readReviewState(PULL), host.peekReviewState?.(PULL)], [received, received]);
});

test("a row operation a host lacks stays absent, and one that could not be read is null still", () => {
  const rows = present(receivingCodeHost({ rows: { pullRequestFieldsOf: () => null } } as unknown as CodeHost).rows, "the received host's rows");
  assert.deepEqual([rows.pullRequestFieldsOf(asked), rows.openRowsOf], [null, undefined]);
});

test("an older plugin's sharedFailureRowsOf: a row not yet closed has no closing time", () => {
  assert.deepEqual(olderRows().sharedFailureRowsOf({ label: "x", state: "open", newest: 1, run: RUN }), [{ number: 1 }]);
});

test("an older plugin's releasesOf: a release with no notes has no body", () => {
  assert.deepEqual(olderRows().releasesOf({ repo: "o/r", run: RUN }), [{ tag_name: "v1" }]);
});
