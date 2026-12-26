// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `composeConflictMetrics` is driven over the fake code host's pull requests (A11-160, step 9); the live `conflictMetrics` is never called here
/**
 * Whether real merge commits of this repository's history needed reconciliation, read with git.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergedPRNeededReconciliation, composeConflictMetrics, PR_WINDOW_LIMIT, REPO } from "../../board/board-data.ts";
import type { Seed } from "./conflict-metrics.types.ts";
import { SINCE, NO_RUN, windowWorld } from "./conflict-metrics.test.support.ts";

/**
 * Asserts `true` unless the checkout could not inspect the history, which is an honest skip.
 *
 * @param actual what `mergedPRNeededReconciliation` returned
 * @param testName the test's name, for the skip message
 */
function assertReconciledOrSkip(actual: boolean | null, testName: string): void {
  if (resolvedOrSkipped(actual, testName)) assert.equal(actual, true);
}

function assertCleanOrSkip(actual: boolean | null, testName: string): void {
  if (resolvedOrSkipped(actual, testName)) assert.equal(actual, false);
}

/**
 * `mergedPRNeededReconciliation` returns null when git cannot inspect the commit, as in a shallow clone, and that is a skip, never a pass.
 * The function never throws, so the check reads its return value.
 *
 * @param actual the return value to judge
 * @param testName the test's name, for the skip message
 */
function resolvedOrSkipped(actual: boolean | null, testName: string): actual is boolean {
  if (actual !== null) return true;
  console.log(`SKIPPED: ${testName} -- this checkout could not inspect the commit history `
    + "mergedPRNeededReconciliation needs (a shallow clone) -- an honest skip, not a pass.");
  return false;
}

test("mergedPRNeededReconciliation: THE REAL RECONCILED CASE -- PR #503's merge commit synced main twice", () => {
  const result = mergedPRNeededReconciliation({ number: 503,
    mergeCommit: { oid: "5fd57e051db0784fe23d24bf91700d8ce681f69f" } });
  assertReconciledOrSkip(result, "PR #503's reconciled case");
});

test("mergedPRNeededReconciliation: THE REAL CLEAN CASE -- PR #502's merge commit needed no sync at all", () => {
  const result = mergedPRNeededReconciliation({ number: 502,
    mergeCommit: { oid: "67e4022226c35629a319d3eade62a0d6460fd784" } });
  assertCleanOrSkip(result, "PR #502's clean case");
});

test("mergedPRNeededReconciliation: a bogus sha is unresolvable (null), not thrown and not a false clean", () => {
  assert.equal(mergedPRNeededReconciliation({ number: 1, mergeCommit: { oid: "0".repeat(40) } }), null);
});

/** Its merge commit is a real commit of this repository, the one the reconciliation tests above read; it resolves only with full history. */
const RECONCILED: Seed = { number: 503, createdAt: "2026-09-08T00:00:00Z", merged: true, mergedAt: "2026-09-08T00:30:00Z",
  closedAt: "2026-09-08T00:30:00Z", mergeCommit: "5fd57e051db0784fe23d24bf91700d8ce681f69f", files: ["a.mjs"] };

const CLEAN: Seed = { number: 502, createdAt: "2026-09-08T00:00:00Z", merged: true, mergedAt: "2026-09-08T02:00:00Z",
  closedAt: "2026-09-08T02:00:00Z", mergeCommit: "67e4022226c35629a319d3eade62a0d6460fd784", files: ["a.mjs", "b.mjs"] };

const NO_COMMIT: Seed = { number: 9001, createdAt: "2026-09-08T00:00:00Z", merged: true, mergedAt: "2026-09-08T00:10:00Z",
  closedAt: "2026-09-08T00:10:00Z", files: ["a.mjs"] };

const CLOSED: Seed = { number: 9002, createdAt: "2026-09-08T01:00:00Z", merged: false, mergedAt: null,
  closedAt: "2026-09-08T01:05:00Z", files: ["c.mjs"] };

/** GitHub's old `closed:` listing returned merged pull requests in the CLOSED state, so the caller must not count this one as closed unmerged. */
const CLOSED_BUT_MERGED: Seed = { number: 9003, createdAt: "2026-09-01T00:00:00Z", merged: false, mergedAt: "2026-09-08T03:00:00Z",
  closedAt: "2026-09-08T03:00:00Z", files: ["d.mjs"] };

test("composeConflictMetrics: THE COMPOSED SHAPE over the world's pull requests -- every window read, and every figure", () => {
  const { asks } = windowWorld([RECONCILED, CLEAN, NO_COMMIT, CLOSED, CLOSED_BUT_MERGED]);
  const result = composeConflictMetrics(SINCE, { run: NO_RUN });
  assert.deepEqual(asks().map(({ kind, states, orderBy, repo, since, maxPages }) => ({ kind, states, orderBy, repo, since, maxPages })), [
    { kind: "pullRequests", states: ["OPEN", "CLOSED", "MERGED"], orderBy: "CREATED_AT", repo: REPO, since: SINCE, maxPages: PR_WINDOW_LIMIT / 100 },
    { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo: REPO, since: SINCE, maxPages: PR_WINDOW_LIMIT / 100 },
    { kind: "pullRequests", states: ["CLOSED"], orderBy: "UPDATED_AT", repo: REPO, since: SINCE, maxPages: PR_WINDOW_LIMIT / 100 },
  ], "the three window reads the live call makes, in order, each with its states, its order and its page bound");
  assert.equal(result.since, SINCE);
  assert.ok(result.method.length > 20, "the method must be a real sentence, not a placeholder");
  assert.equal(result.opened, 4);
  assert.equal(result.merged, 3);
  assert.equal(result.closedUnmerged, 1, "a merged PR in the `closed:` listing is not closed-unmerged");
  assert.equal(result.lifetimeMinutes.count, 3);
  assert.deepEqual(result.hotspotFiles, [{ path: "a.mjs", prCount: 3 }, { path: "b.mjs", prCount: 1 },
    { path: "c.mjs", prCount: 1 }], "deduped by PR number across the three listings, and without the merged pull request the `closed` window also held");
  assert.equal(result.reconciliation.of, 3);
  if (result.reconciliation.unresolvable === 3) {
    console.log("SKIPPED the resolved-count half: this checkout could not inspect #503/#502 (a shallow clone).");
    assert.equal(result.reconciliation.neededReconciliation, 0);
  } else {
    assert.deepEqual(result.reconciliation, { neededReconciliation: 1, of: 3, unresolvable: 1 });
  }
});
