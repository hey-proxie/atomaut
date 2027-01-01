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
    removals: [{ at: "2026-12-25T04:10:00Z", reason: "failed_checks", by: null, groupCommit: "abc" }], follows: { reverts: [], causedBy: [] } }]);
});

/** The lines of a description that say what it follows, among ones that only quote or mention such a line. */
const BODY = [
  "Reverts a/b#3", "Reverts c/d#4\r", "This Reverts a/b#5", "Reverts a/b#6 in part", "`Reverts a/b#8`",
  "Caused-by: https://github.com/a/b/pull/9", "Caused-by: <https://github.com/c/d/pull/10>\r", "Caused-by: HEY-11", "Caused-by: <pull request url or ticket key>", "Write a `Caused-by: HEY-12` line.",
  "<!--", "Caused-by: HEY-13", "-->", "```", "Reverts a/b#14", "~~~", "Caused-by: HEY-15", "```", "  ~~~text", "Caused-by: HEY-16", "  ~~~", "Caused-by: HEY-17", "```", "Caused-by: HEY-18",
].join("\n");

test("HEY-636: a pull request's description says what it reverts and what caused it, and a quoted line says nothing", async () => {
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, async () => page([{ ...NODE, body: BODY }]));
  assert.deepEqual(pulls?.[0].follows, {
    reverts: ["https://github.com/a/b/pull/3", "https://github.com/c/d/pull/4"],
    causedBy: ["https://github.com/a/b/pull/9", "https://github.com/c/d/pull/10", "HEY-11", "HEY-17"],
  });
});

testEach("HEY-636: what only looks like a fence or a comment hides nothing after it, and what is one hides to its close", [
  { name: "a line that opens with inline code", body: "```foo()``` throws.\n\nCaused-by: HEY-1", causedBy: ["HEY-1"] },
  { name: "comment marks in inline code", body: "Strip `<!--` marks.\n\nCaused-by: HEY-1\n\nand `-->` too", causedBy: ["HEY-1"] },
  { name: "a comment never closed in mid-line", body: "a <!-- b\nCaused-by: HEY-1", causedBy: ["HEY-1"] },
  { name: "a comment never closed that opens its line", body: "<!--\nCaused-by: HEY-1", causedBy: [] },
  { name: "a shorter fence inside a longer one", body: "````md\n```\nCaused-by: HEY-1\n```\n````", causedBy: [] },
  { name: "a line with a language inside a fence", body: "```\n```js\nCaused-by: HEY-1\n```", causedBy: [] },
  { name: "a fence never closed", body: "~~~\nCaused-by: HEY-1", causedBy: [] },
  { name: "a line that a closed comment opens", body: "<!-- why -->Caused-by: HEY-1", causedBy: ["HEY-1"] },
  { name: "a line that inline code opens", body: "`x`Caused-by: HEY-1", causedBy: [] },
  { name: "a line after a closed fence", body: "```\r\na\r\n```\r\nCaused-by: HEY-1\r\n", causedBy: ["HEY-1"] },
], async ({ body, causedBy }) => {
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, async () => page([{ ...NODE, body }]));
  assert.deepEqual(pulls?.[0].follows?.causedBy, causedBy);
});

test("HEY-636: the search asks for each pull request's description", async () => {
  const asked: string[][] = [];
  await readMergedPulls(["a/b"], WINDOW, async (arguments_) => { asked.push(arguments_); return page([NODE]); });
  assert.match(asked[0].join(" "), /createdAt mergedAt body author/);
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

/** A list cut at `nodes`: with more after them when `end` is `after`, else with `end` the cursor of what is before them. */
const cut = (nodes: unknown[], end: "after" | "before") => ({ nodes, pageInfo: end === "after" ? { hasNextPage: true, endCursor: "r1" } : { hasPreviousPage: true, startCursor: end } });

const review = (submittedAt: string, login: string) => ({ state: "APPROVED", submittedAt, author: { login } });
const removal = (createdAt: string) => ({ createdAt, reason: "manual", actor: null, beforeCommit: null });

/** A `gh` whose search gives `node`, and whose pages of one list of it are `beyond`, by cursor, and which keeps each call in `asked`. */
const pagedGh = (node: unknown, beyond: Record<string, object>, asked: string[][] = []) => async (arguments_: string[]) => {
  asked.push(arguments_);
  const cursor = arguments_.find((each) => each.startsWith("cursor="));
  return cursor === undefined ? page([node]) : JSON.stringify({ data: { node: { page: beyond[cursor.slice("cursor=".length)] } } });
};

test("HEY-440: every removal is read, however many pages they take, oldest first", async () => {
  const node = { ...NODE, id: "PR_7", timelineItems: cut([removal("2026-12-25T03:00:00Z")], "before") };
  const beyond = { before: cut([removal("2026-12-25T02:00:00Z")], "older" as "before"), older: { nodes: [removal("2026-12-25T01:30:00Z")], pageInfo: { hasPreviousPage: false } } };
  const asked: string[][] = [];
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, pagedGh(node, beyond, asked));
  assert.deepEqual(pulls?.[0].removals.map(({ at }) => at), ["2026-12-25T01:30:00Z", "2026-12-25T02:00:00Z", "2026-12-25T03:00:00Z"]);
  assert.ok(asked[1].includes("id=PR_7"));
});

test("HEY-440: an approval older than the last page, where that page has none before the merge, is read", async () => {
  const node = { ...NODE, approvals: cut([{ submittedAt: "2026-12-25T06:00:00Z" }], "before") };
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, pagedGh(node, { before: { nodes: [{ submittedAt: "2026-12-25T04:30:00Z" }], pageInfo: {} } }));
  assert.equal(pulls?.[0].approvedAt, "2026-12-25T04:30:00Z");
});

test("HEY-440: a first review by another beyond the author's own is read", async () => {
  const node = { ...NODE, reviews: cut([review("2026-12-25T01:10:00Z", "worker")], "after") };
  const [{ pulls }] = await readMergedPulls(["a/b"], WINDOW, pagedGh(node, { r1: { nodes: [review("2026-12-25T01:20:00Z", "r")], pageInfo: {} } }));
  assert.equal(pulls?.[0].firstReviewAt, "2026-12-25T01:20:00Z");
});

test("HEY-440: a list whose first page already answers is not read further", async () => {
  const node = { ...NODE, reviews: { ...NODE.reviews, pageInfo: { hasNextPage: true, endCursor: "r1" } }, approvals: { ...NODE.approvals, pageInfo: { hasPreviousPage: true, startCursor: "before" } } };
  const asked: string[][] = [];
  await readMergedPulls(["a/b"], WINDOW, pagedGh(node, {}, asked));
  assert.equal(asked.length, 1);
});

testEach<UnreadCase>("HEY-440: a repository that cannot be read whole is null, never empty", [
  { name: "a refused call", repository: "a/b", answer: async () => { throw new Error("no"); } },
  { name: "no search in the answer", repository: "a/b", answer: async () => "{}" },
  { name: "a repository the account cannot see, which a search answers as empty", repository: "a/b", answer: async () => JSON.stringify({ data: { repository: null, search: { issueCount: 0, pageInfo: {}, nodes: [] } } }) },
  { name: "more results than a search gives", repository: "a/b", answer: async () => page([NODE], { issueCount: 1001 }) },
  { name: "a further page of a list that cannot be read", repository: "a/b", answer: async () => page([{ ...NODE, timelineItems: cut([], "before") }]) },
  { name: "a name that is no repository", repository: "not a repository", answer: async () => page([]) },
], async ({ repository, answer }) => {
  assert.deepEqual(await readMergedPulls([repository], WINDOW, answer), [{ repository, pulls: null }]);
});
