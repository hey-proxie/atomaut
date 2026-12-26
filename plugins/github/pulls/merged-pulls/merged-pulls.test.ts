// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is a function of the test
/** HEY-440: `readMergedPulls`, the merged pull requests of a stretch with their reviews and merge queue removals. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../../../src/lib/test-each.ts";
import { mergedSearch, readMergedPulls } from "./merged-pulls.ts";
import type { UnreadCase } from "./merged-pulls.types.ts";

const WINDOW = { since: "2026-12-25T00:00:00.000Z", until: "2026-12-26T00:00:00.000Z" };
const NODE = {
  number: 7, url: "https://github.com/a/b/pull/7", createdAt: "2026-12-25T01:00:00Z", mergedAt: "2026-12-25T05:00:00Z", author: { login: "worker" },
  reviews: { nodes: [{ state: "COMMENTED", submittedAt: "2026-12-25T01:30:00Z", author: { login: "worker" } }, { state: "PENDING", submittedAt: null, author: { login: "r" } }, { state: "CHANGES_REQUESTED", submittedAt: "2026-12-25T02:00:00Z", author: { login: "r" } }] },
  approvals: { nodes: [{ submittedAt: "2026-12-25T03:00:00Z" }, { submittedAt: "2026-12-25T04:00:00Z" }, { submittedAt: "2026-12-25T06:00:00Z" }] },
  timelineItems: { nodes: [
    { createdAt: "2026-12-25T04:10:00Z", reason: "failed_checks", actor: { login: "github-merge-queue" }, beforeCommit: { oid: "abc" } },
    { createdAt: "2026-12-25T05:00:00Z", reason: "merged", actor: { login: "github-merge-queue" }, beforeCommit: { oid: "def" } },
  ] },
};

const page = (nodes: unknown[], more: object = {}) => JSON.stringify({ data: { repository: { id: "R_1" }, search: { issueCount: nodes.length, pageInfo: { hasNextPage: false }, nodes, ...more } } });

test("HEY-440: the search is of the pull requests merged from since up to, not at, until", () => {
  assert.equal(mergedSearch("a/b", WINDOW), "repo:a/b is:pr is:merged merged:2026-12-25T00:00:00Z..2026-12-25T23:59:59Z");
});

test("HEY-440: a pull request is read with its first review by another, its last approval before the merge and its removals, the merge left out", async () => {
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, async () => page([NODE]));
  assert.deepEqual(pulls, [{ url: NODE.url, repository: "a/b", number: 7, openedAt: NODE.createdAt, mergedAt: NODE.mergedAt, firstReviewAt: "2026-12-25T02:00:00Z", approvedAt: "2026-12-25T04:00:00Z",
    removals: [{ at: "2026-12-25T04:10:00Z", reason: "failed_checks", by: null, groupCommit: "abc" }] }]);
});

test("HEY-440: every page is read", async () => {
  const asked: string[][] = [];
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, async (arguments_) => {
    asked.push(arguments_);
    return asked.length === 1 ? page([NODE], { issueCount: 2, pageInfo: { hasNextPage: true, endCursor: "c1" } }) : page([NODE]);
  });
  assert.equal(pulls?.length, 2);
  assert.ok(asked[1].includes("after=c1") && asked[0].every((each) => !each.startsWith("after=")));
});

testEach<UnreadCase>("HEY-440: a repository that cannot be read whole is null, never empty", [
  { name: "a refused call", repository: "a/b", answer: async () => { throw new Error("no"); } },
  { name: "no search in the answer", repository: "a/b", answer: async () => "{}" },
  { name: "a repository the account cannot see, which a search answers as empty", repository: "a/b", answer: async () => JSON.stringify({ data: { repository: null, search: { issueCount: 0, pageInfo: {}, nodes: [] } } }) },
  { name: "more results than a search gives", repository: "a/b", answer: async () => page([NODE], { issueCount: 1001 }) },
  { name: "a name that is no repository", repository: "not a repository", answer: async () => page([]) },
], async ({ repository, answer }) => {
  assert.deepEqual(await readMergedPulls([repository], WINDOW, answer), [{ repository, pulls: null }]);
});
