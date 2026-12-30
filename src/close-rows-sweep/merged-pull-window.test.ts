/** Tests of `merged-pull-window.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { ago,mergedPull, worldWith } from "../packaging/closed-row/close-rows-sweep.test.support.ts";
import { forgetActivation } from "../plugins/active.ts";
import { isRetryTransientOn, MERGED_READ_ATTEMPTS, mergedPrsInWindow,readWithRetry } from "./merged-pull-window.ts";

afterEach(() => forgetActivation());

/**
 * A read that answers `answers` in order (an Error throws, anything else returns); the last answer repeats. Counts its calls.
 * @param answers what each call answers, in order
 */
function sequenced(answers: (unknown | Error)[]) {
  let calls = 0;
  const read = () => {
    const answer = answers[Math.min(calls, answers.length - 1)];
    calls += 1;
    if (Error.isError(answer)) throw answer;
    return answer;
  };
  return { read, calls: () => calls };
}

test("done-when 1, unit: a 502 on the first read and a list on the second returns the list, after one wait", () => {
  const { read, calls } = sequenced([new Error("Command failed: gh api graphql\ngh: HTTP 502"), ["PR 5214"]]);
  const pauses: number[] = [];
  assert.deepEqual(readWithRetry(read, (ms) => { pauses.push(ms); }), ["PR 5214"]);
  assert.equal(calls(), 2, "read again once");
  assert.deepEqual(pauses, [1000], "one wait, before the second attempt");
});

test("done-when 2, unit: a read that answers 502 on every attempt is tried MERGED_READ_ATTEMPTS times and no more, and the throw names the attempts", () => {
  assert.equal(MERGED_READ_ATTEMPTS, 3, "the cap the row names");
  const { read, calls } = sequenced([new Error("gh: HTTP 502")]);
  const pauses: number[] = [];
  assert.throws(() => readWithRetry(read, (ms) => { pauses.push(ms); }), (error: Error) => {
    assert.match(error.message, /^all 3 attempts failed, the last with: gh: HTTP 502$/);
    return true;
  });
  assert.equal(calls(), 3, "three attempts in all");
  assert.deepEqual(pauses, [1000, 2000], "a wait before the second and the third attempt, none after the last");
});

test("the 4xx clause, unit: a 404 is thrown on its first attempt, unchanged, and is not asked again", () => {
  const refusal = new Error("Command failed: gh api graphql\ngh: HTTP 404 (Not Found)");
  const { read, calls } = sequenced([refusal, ["never reached"]]);
  const pauses: number[] = [];
  assert.throws(() => readWithRetry(read, (ms) => { pauses.push(ms); }), (error: unknown) => error === refusal);
  assert.equal(calls(), 1, "one attempt");
  assert.deepEqual(pauses, [], "no wait");
});

test("a failure that carries no HTTP status is not a transient 5xx and is not retried", () => {
  const { read, calls } = sequenced([new Error("getaddrinfo ENOTFOUND api.github.com")]);
  assert.throws(() => readWithRetry(read, () => {}), /ENOTFOUND/);
  assert.equal(calls(), 1);
});

test("done-when 3, the switch: `sweep.retryTransient` is OFF unless the CI environment says `1`", () => {
  assert.equal(isRetryTransientOn({}), false, "unset is OFF");
  assert.equal(isRetryTransientOn({ SWEEP_RETRY_TRANSIENT: "0" }), false);
  assert.equal(isRetryTransientOn({ SWEEP_RETRY_TRANSIENT: "true" }), false, "only `1` is on");
  assert.equal(isRetryTransientOn({ SWEEP_RETRY_TRANSIENT: "1" }), true);
});

test("mergedPrsInWindow: the window is an ISO timestamp roughly `windowMinutes` ago: a merge before it is not returned, one inside it is", () => {
  worldWith([mergedPull(3, ago(5)), mergedPull(2, ago(40)), mergedPull(9, ago(600)), mergedPull(1, ago(50))]);
  assert.deepEqual(mergedPrsInWindow("owner/repo", 45).map((pr) => pr.number), [3, 2],
    "#9 was merged ten hours ago and #1 fifty minutes ago, outside a 45 minute window");
});

test("mergedPrsInWindow: a read that fails THROWS, never an empty list that reads as 'nothing merged' (negative control)", () => {
  const world = worldWith([mergedPull(232, ago(1))]);
  world.failures.set("readMergedPullRequests", new Error("gh: 502"));
  assert.throws(() => mergedPrsInWindow("owner/repo", 45), /gh: 502/);
  world.failures.delete("readMergedPullRequests");
  assert.deepEqual(mergedPrsInWindow("owner/repo", 45), [{ number: 232 }], "control: the same world, read, is the list");
  world.pulls.clear();
  assert.deepEqual(mergedPrsInWindow("owner/repo", 45), [], "control: an answered empty window IS []");
});
