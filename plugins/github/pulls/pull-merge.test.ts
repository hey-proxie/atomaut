// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stub that answers from a table and records each call: no network
/** HEY-171: how a pull request ended, as the code host reads it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PULL_MERGE_FIELDS, pullMergeArgs, readPullMerge } from "./pull-merge.ts";
import type { AsyncGh } from "../index.types.ts";

const URL = "https://github.com/o/r/pull/121";
const SHA = "a".repeat(40);

/**
 * A `gh` that answers `text` and records each call.
 * @param text what `gh` prints
 * @param calls where each call's arguments are recorded
 */
const answering = (text: string, calls: string[][] = []): AsyncGh => async (args) => { calls.push(args); return text; };

test("HEY-171: a merged pull request is read with one `gh pr view` by number and repository, naming its merge commit and time", async () => {
  const calls: string[][] = [];
  const found = await readPullMerge(URL, answering(JSON.stringify({ state: "MERGED", mergedAt: "2026-12-17T11:42:10Z", mergeCommit: { oid: SHA }, closedAt: "2026-12-17T11:42:10Z" }), calls));
  assert.deepEqual(found, { state: "merged", mergedAt: "2026-12-17T11:42:10Z", mergeCommit: SHA, closedAt: "2026-12-17T11:42:10Z" });
  assert.deepEqual(calls, [["pr", "view", "121", "-R", "o/r", "--json", PULL_MERGE_FIELDS]]);
});

test("HEY-171: a merged pull request that prints no merge commit is read with a null commit, not refused", async () => {
  const found = await readPullMerge(URL, answering(JSON.stringify({ state: "MERGED", mergedAt: "2026-12-17T11:42:10Z", mergeCommit: null, closedAt: "2026-12-17T11:42:10Z" })));
  assert.deepEqual([found?.state, found?.mergeCommit, found?.mergedAt], ["merged", null, "2026-12-17T11:42:10Z"]);
});

test("HEY-171: an open pull request has no time and no commit, and a closed one has a close time and no commit", async () => {
  assert.deepEqual(await readPullMerge(URL, answering(JSON.stringify({ state: "OPEN", mergedAt: null, mergeCommit: null, closedAt: null }))), { state: "open", mergedAt: null, mergeCommit: null, closedAt: null });
  const zero = "0001-01-01T00:00:00Z";
  assert.deepEqual(await readPullMerge(URL, answering(JSON.stringify({ state: "CLOSED", mergedAt: zero, mergeCommit: null, closedAt: "2026-12-17T12:00:00Z" }))), { state: "closed", mergedAt: null, mergeCommit: null, closedAt: "2026-12-17T12:00:00Z" });
});

test("HEY-171: an address that is no pull request is not asked, and an answer that cannot be read, a state it does not know and a refusal are each null", async () => {
  const calls: string[][] = [];
  assert.equal(await readPullMerge("https://example.com/o/r/issues/1", answering("{}", calls)), null);
  assert.equal(pullMergeArgs("not a url"), null);
  assert.deepEqual(calls, []);
  assert.equal(await readPullMerge(URL, answering("not json")), null);
  assert.equal(await readPullMerge(URL, answering(JSON.stringify({ state: "DRAFT" }))), null);
  assert.equal(await readPullMerge(URL, async () => { throw new Error("gh: HTTP 502"); }), null);
});
