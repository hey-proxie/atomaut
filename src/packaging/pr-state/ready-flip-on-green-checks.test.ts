import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { requiredWhenNeeded } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { PullRequestReport } from "./ready-flip-on-green-checks.types.ts";

afterEach(() => forgetActivation());

const HEAD = "a".repeat(40);
const REQUIRED = ["gate"];
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];
const RED_STAMP = { state: "red", reasons: ["no worktree of a11ign is at head aaaaaaaaa, so there is no stamp for it"], project: "a11ign" };

const verdict = (head: string, by: string, word: string) => ({ body: `Review of #7 at \`${head.slice(0, 8)}\`, by \`${by}\`: ${word}.` });
/**
 * The positive control: a convinced draft at HEAD, a RED stamp, and the one required check green at HEAD.
 * @param over the fields a test sets differently from the positive control
 */
const draft = (over: PullRequestReport = {}): PullRequestReport => ({
  number: 7, isDraft: true, headRefOid: HEAD, body: "b", headRefName: "agent/x",
  statusCheckRollup: GREEN, author: { login: "a11ign-ai-workers" }, isCrossRepository: false, labels: [{ name: "session:worker-1" }],
  comments: [verdict(HEAD, "reviewer-7", "convinced")], verifyStamp: RED_STAMP, ...over,
});

test("#3448: the required list is read when a draft is green or anything is red, and never for a queue of ready pull requests", () => {
  const reads: string[] = [];
  const read = () => { reads.push("branches/main"); return REQUIRED; };
  assert.deepEqual(requiredWhenNeeded([draft()], read), REQUIRED, "a green draft asks");
  assert.deepEqual(requiredWhenNeeded([draft({ isDraft: false, statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] })], read), REQUIRED, "a red check asks, draft or not");
  assert.equal(reads.length, 2, "CONTROL: the two asking cases each paid one read");
  assert.equal(requiredWhenNeeded([draft({ isDraft: false })], read), null, "a green READY pull request asks nothing");
  assert.equal(requiredWhenNeeded([draft({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS", conclusion: null }] })], read), null, "a draft still running asks nothing");
  assert.equal(reads.length, 2, "and neither of those paid a read");
});
