// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a function; nothing is run
import assert from "node:assert/strict";
import { test } from "node:test";
import { readQueuedHead } from "../../merge-flow/merge-queue.ts";
import { readApprovedUnqueued, unqueuedArguments } from "./unqueued.ts";
import type { CheckListPage, CheckReadOptions, GhAnswer } from "./unqueued.types.ts";

const pull = ({ checks, hasNextPage }: CheckListPage) => ({
  number: 1, url: "https://github.com/o/r/pull/1", title: "t", isDraft: false, headRefOid: "a", reviewDecision: "APPROVED", autoMergeRequest: null, mergeQueueEntry: null, author: null, labels: { nodes: [] }, latestOpinionatedReviews: { nodes: [] },
  removals: { nodes: [{ createdAt: "2026-12-25T06:00:00Z", reason: "failed_checks", actor: null, beforeCommit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage }, nodes: checks } } } }] },
  since: { nodes: [{ __typename: "RemovedFromMergeQueueEvent" }] },
});

const failedJobsOf = async (checks: Record<string, unknown>[], options?: CheckReadOptions) => {
  const read = await readApprovedUnqueued(["o/r"], async () => JSON.stringify({ data: { r0: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull({ checks, hasNextPage: options?.hasNextPage ?? false })] } } } }));
  return read![0]!.pulls![0]!.removal!.failedJobs;
};

test("HEY-396: repository names go to GraphQL as variables, never into the query", () => {
  const arguments_ = unqueuedArguments(["owner-one/repo-one", "owner-two/repo-two"]);
  const query = arguments_.find((argument) => argument.startsWith("query="))!;
  assert.doesNotMatch(query, /owner-one|repo-two/);
  assert.deepEqual(arguments_.filter((argument) => /^[on]\d=/.test(argument)), ["o0=owner-one", "n0=repo-one", "o1=owner-two", "n1=repo-two"]);
});

test("HEY-396: a name that is not owner/name is unread and not asked", async () => {
  let calls = 0;
  const read = await readApprovedUnqueued(["not a repository"], async () => { calls += 1; return ""; });
  assert.deepEqual([read, calls], [[{ repository: "not a repository", pulls: null, complete: false, limit: 100 }], 0]);
});

test("HEY-396: a failed commit status is a failed job, and a check list cut before any failure is unread, not empty", async () => {
  assert.deepEqual(await failedJobsOf([{ context: "ci/legacy", state: "ERROR" }, { name: "slow", conclusion: "TIMED_OUT" }, { name: "ok", conclusion: "SUCCESS" }]), ["ci/legacy", "slow"]);
  assert.deepEqual(await failedJobsOf([{ name: "ok", conclusion: "SUCCESS" }]), []);
  assert.equal(await failedJobsOf([{ name: "ok", conclusion: "SUCCESS" }], { hasNextPage: true }), null);
});

test("HEY-396 (b): the head a merge group built is its commit's second parent, and null for a commit with one parent or a refused read", async () => {
  const url = "https://github.com/o/r/pull/1";
  const headOf = (answer: GhAnswer) => readQueuedHead(url, "1".repeat(40), async () => answer());
  assert.equal(await headOf(() => JSON.stringify({ parents: [{ sha: "base" }, { sha: "built" }] })), "built");
  assert.equal(await headOf(() => JSON.stringify({ parents: [{ sha: "base" }] })), null);
  assert.equal(await headOf(() => { throw new Error("HTTP 404"); }), null);
});

const pageOf = (count: number) => {
  const names = Array.from({ length: count }, (_, at) => `o/r${at}`);
  return Number(/pullRequests\(states: OPEN, first: (\d+)/.exec(unqueuedArguments(names)[3]!)![1]);
};

test("HEY-396: however many repositories, one query stays under GitHub's node limit by reading fewer of each", () => {
  assert.deepEqual([pageOf(4), pageOf(30), pageOf(100)], [100, 75, 22]);
});
