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

test("a past pull request is read with GETs: when, the parent of its oldest commit, its diff and every comment that says something", () => {
  const { seen, run } = answering({
    [PULL]: JSON.stringify({ created_at: "2026-02-01T10:00:00Z", merged_at: null }),
    [`${PULL}/commits`]: JSON.stringify([[{ parents: [{ sha: "start" }] }], [{ parents: [{ sha: "later" }] }]]),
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

test("a pull request with no commit listed has no start, and a merged one says when", () => {
  const { run } = answering({ [PULL]: JSON.stringify({ created_at: "c", merged_at: "m" }) });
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
