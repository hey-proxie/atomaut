/**
 * The capture's two reads over a stubbed `gh`: what each asks, and what it makes of the answers.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commitsNamingOf, pastPullOf } from "./past-pull.ts";

const PULL = "repos/o/r/pulls/7";

/** A `run` that records what it was asked and answers from `answers`, by the path or the diff asked for. */
function answering(answers: Readonly<Record<string, string>>) {
  const seen: string[][] = [];
  const run = (arguments_: string[]): string => {
    seen.push(arguments_);
    const path = arguments_.find((argument) => argument.startsWith("repos/")) ?? arguments_[3];
    return answers[arguments_.includes("-H") ? "diff" : path] ?? "[[]]";
  };
  return { seen, run };
}

/** The read that finds the commit the pull request's diff stands on, for the base and head that `refs` names. The stubbed commit listing's parent is another commit: that of a branch that merged main. */
const COMPARE = "repos/o/r/compare/recorded...tip?per_page=1";
const refs = { base: { sha: "recorded" }, head: { sha: "tip" } };

test("a past pull request is read with GETs: when, the merge base of its base and head, its diff and every comment that says something", () => {
  const { seen, run } = answering({
    [PULL]: JSON.stringify({ created_at: "2026-02-01T10:00:00Z", merged_at: null, ...refs }),
    [`${PULL}/commits`]: JSON.stringify([[{ parents: [{ sha: "before-the-merge-of-main" }] }]]),
    [COMPARE]: JSON.stringify({ merge_base_commit: { sha: "start" } }),
    [`${PULL}/reviews`]: JSON.stringify([[{ body: "fix it", user: { login: "rev" }, submitted_at: "t1" }, { body: "" }, { body: null }]]),
    [`${PULL}/comments`]: JSON.stringify([[{ body: "here", path: "a.ts", created_at: "t2" }, { body: "undated" }]]),
    diff: "diff --git a/a b/a",
  });
  assert.deepEqual(pastPullOf({ repo: "o/r", number: 7, run }), {
    createdAt: "2026-02-01T10:00:00Z", mergedAt: null, startSha: "start", diff: "diff --git a/a b/a",
    comments: [{ author: "rev", at: "t1", path: null, body: "fix it" }, { author: "", at: "t2", path: "a.ts", body: "here" }, { author: "", at: "", path: null, body: "undated" }],
  });
  assert.ok(seen.every((arguments_) => arguments_[0] === "api" && !arguments_.includes("-X")));
});

test("a comparison that names no merge base has no start, and a merged pull request says when", () => {
  const { run } = answering({ [PULL]: JSON.stringify({ created_at: "c", merged_at: "m", ...refs }), [COMPARE]: "{}" });
  const { startSha, mergedAt, comments } = pastPullOf({ repo: "o/r", number: 7, run });
  assert.deepEqual([startSha, mergedAt, comments], [null, "m", []]);
});

test("the commits that name a ticket are searched with a GET", () => {
  const seen: string[][] = [];
  const run = (arguments_: string[]): string => {
    seen.push(arguments_);
    return JSON.stringify({ items: [{ sha: "s", commit: { message: "ABC-1 fix", committer: { date: "d" } } }] });
  };
  assert.deepEqual(commitsNamingOf({ repo: "o/r", text: "ABC-1", run }), [{ sha: "s", at: "d", message: "ABC-1 fix" }]);
  assert.deepEqual(seen, [["api", "-X", "GET", "search/commits", "-f", 'q=repo:o/r "ABC-1"', "-f", "per_page=100"]]);
});
