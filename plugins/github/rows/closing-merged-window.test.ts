// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every operation is handed a stub `run`; nothing here spawns `gh` or needs a token
/**
 * A11-160 (step 9): WHAT `close-rows-sweep.ts`'s `mergedPrsInWindow` ASKS OF GITHUB, AS THE PLUGIN READS IT. Moved from `src/packaging/closed-row/close-rows-sweep.test.ts`, where the cases drove `mergedPrsInWindow` with an injected `gh`
 * (#394, #5076): the sweep's window, its number list and its refusal are core's and its test runs on the fake code host; the argument list the sweep's request builds (a connection of MERGED pull requests,
 * ordered by update, `main` as the base) and the reading of the answer (the base filter, `mergedAt` against the window) are the plugin's `readMergedPullRequests`, asked here with the sweep's own request.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readsRowsSince, sinceAnswer } from "../../../src/packaging/row-state/rows-by-label-fixtures.ts";
import { readMergedPullRequests } from "./row-lifecycle/rows-since.ts";
import type { MergedPullOptions, SinceRunner } from "./closing-merged-window.types.ts";

class CutShort extends Error {}
const POOL = { probe: [], fromResponse: () => null, rawResponse: () => null, fromRateLimitField: () => null };
const DEPS = { pool: POOL, WindowCutShort: CutShort };

/**
 * A merged pull request as the connection returns it.
 * @param number the pull request's number
 * @param mergedAt when it merged, as an ISO time
 * @param options the branch it merged into and when it last changed, never before `mergedAt`
 * @param options.base the branch it merged into
 * @param options.updatedAt when it last changed, never before `mergedAt`
 */
const merged = (number: number, mergedAt: string, options: MergedPullOptions = {}) => {
  const { base = "main", updatedAt = mergedAt } = options;
  return { number, mergedAt, updatedAt, baseRefName: base };
};
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/**
 * The request `mergedPrsInWindow` makes for a window of 45 minutes.
 * @param run answers the request's argument list
 */
const sweepRead = (run: SinceRunner) =>
  readMergedPullRequests({ repo: "owner/repo", select: "number", run, base: "main", window: { since: ago(45) } }, DEPS);

test("the sweep's merged list is the MERGED pull requests of the repository as a connection -- never a search, and never an unscoped list", () => {
  const calls: string[][] = [];
  readMergedPullRequests({ repo: "a11ign/a11ign", select: "number", run: (arguments_) => { calls.push(arguments_); return sinceAnswer(arguments_, []); }, base: "main", window: { since: ago(45) } }, DEPS);
  assert.equal(calls.length, 1);
  assert.deepEqual(readsRowsSince(calls[0]), { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", label: null, repo: "a11ign/a11ign", after: null },
    "THE RISK #394 NAMES: a PR that did not merge must never be in this list at all -- proven at the query, not by a downstream filter that could be forgotten");
  assert.ok(!calls[0].includes("--search") && !calls[0].includes("--label"), "no argv is a GitHub search");
  assert.match(calls[0].find((argument) => argument.startsWith("query=")) ?? "", /nodes\{number mergedAt baseRefName updatedAt\}/, "the base and the merge time are asked for, since the filters read them");
});

test("the window is read by each pull request's own `mergedAt`: a merge before it is not returned, one inside it is, and a row only UPDATED inside it is not", () => {
  const rows = [merged(3, ago(5)), merged(2, ago(40)), merged(9, ago(600), { base: "main", updatedAt: ago(1) }), merged(1, ago(50), { base: "main", updatedAt: ago(30) })];
  assert.deepEqual(sweepRead((arguments_) => sinceAnswer(arguments_, rows)).map((pr) => pr.number), [3, 2],
    "#9 was merged ten hours ago and updated a minute ago (a comment): read, and dropped by its own mergedAt; #1 merged 50 minutes ago is outside a 45 minute window");
});

test("only pull requests merged into `main` are returned (the base filter is kept)", () => {
  const rows = [merged(5, ago(2), { base: "main" }), merged(6, ago(3), { base: "release" }), merged(7, ago(4), { base: "main" })];
  assert.deepEqual(sweepRead((arguments_) => sinceAnswer(arguments_, rows)).map((pr) => pr.number), [5, 7]);
});

test("a read that fails THROWS, and an answer that is not JSON throws: never an empty list that reads as 'nothing merged' (negative control)", () => {
  assert.throws(() => sweepRead(() => { throw new Error("gh: 502"); }), /gh: 502/);
  assert.throws(() => sweepRead(() => "not json"), SyntaxError);
  assert.deepEqual(sweepRead((arguments_) => sinceAnswer(arguments_, [])), [], "control: an answered empty window IS []");
});
