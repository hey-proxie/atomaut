/** Reviewer orders by head and patch: a green pull request's review at its head, a patch equal across heads, and a comment-only verdict. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { patchIdOfDiff } from "../../review/review-verdict.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { readCommitShas, readPatchId, withPatchIds } from "../../work-gate/causes/pr-reviews.ts";
import { readPrs, GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { seedWorld, noGh, GREEN, RED } from "./gate-builders-fixture.ts";
import type { PatchedPullRequest, PatchIdsField } from "./reviewer-head-and-patch-orders.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const AUTHORED = "a".repeat(40);

const MERGE_UI = "b".repeat(40);

const verdictAt = (n: number, oid: string, word: string) =>
  ({ body: `Review of #${n} at \`${oid.slice(0, 8)}\`, by \`reviewer\`: ${word}.` });

/**
 * The diffs the fake code host is asked for, as `<base>...<head>`, and the one it answers for every head.
 * @param world the fake code host's state
 */
function diffsAsked(world: ReturnType<typeof seedWorld>) {
  const asked: string[] = [];
  const answerAnyDiff = (key: string) => {
    asked.push(key);
    return "diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b\n";
  };
  Object.defineProperty(world.gate.diffs, "get", { value: answerAnyDiff });
  return asked;
}

test("#3045 withPatchIds reads patches ONLY where the review question is genuinely open", () => {
  const asked = diffsAsked(seedWorld());
  const open = readyPr(1, MERGE_UI);
  const settled = readyPr(2, MERGE_UI, { comments: [verdictAt(2, AUTHORED, "convinced")] });
  const red = readyPr(3, MERGE_UI, { statusCheckRollup: RED });
  const labelled = readyPr(5, MERGE_UI, { labels: [{ name: "awaiting-evidence" }] });
  const out = withPatchIds([open, settled, red, labelled], noGh) as PatchedPullRequest[];
  assert.deepEqual(asked, [`main...${MERGE_UI}`, `main...${MERGE_UI}`, `main...${AUTHORED.slice(0, 8)}`],
    "the open one at its head; the answered one at its head AND the head its verdict names; red and labelled: no call");
  assert.deepEqual(Object.keys(out[0].patchIds ?? {}), [MERGE_UI], "the positive control: the open one WAS enriched");
  assert.deepEqual(Object.keys(out[1].patchIds ?? {}), [MERGE_UI, AUTHORED.slice(0, 8)]);
  assert.deepEqual([out[2], out[3]].map((p) => p.patchIds), [undefined, undefined]);
});

test("#3045 a REFUSED read leaves the pull request as it was -- never an empty patch id", () => {
  const world = seedWorld();
  world.failures.set("compareDiffOf", new Error("HTTP 406 diff too large"));
  world.failures.set("commitShasOf", new Error("HTTP 406 diff too large"));
  const [pr] = withPatchIds([readyPr(1, MERGE_UI)], noGh) as PatchIdsField[];
  assert.equal(pr.patchIds, undefined);
  assert.equal(readPatchId(MERGE_UI, "main", noGh), null);
  assert.deepEqual(readCommitShas(1, noGh), null);
  world.failures.clear();
  world.gate.diffs.set(`main...${MERGE_UI}`, "");
  assert.equal(readPatchId(MERGE_UI, "main", noGh), patchIdOfDiff(""), "an empty diff is a real patch, not an unread one");
  const pull = { number: 1, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [] };
  world.pulls.set(1, { ...pull, commits: [] });
  assert.equal(readCommitShas(1, noGh), null, "no commits is not a list either");
  world.pulls.set(1, { ...pull, commits: [AUTHORED, MERGE_UI] });
  assert.deepEqual(readCommitShas(1, noGh), [AUTHORED, MERGE_UI]);
});

test("#3045 the patch read is counted in GH_READS", () => {
  assert.match(GH_READS.conditionalOnUnreviewedGreenPr, /compare\/\{base\}\.\.\.\{head\}/);
  assert.match(GH_READS.conditionalOnUnreviewedGreenPr, /pulls\/\{n\}\/commits/);
});

function readyPr(prNumber: number, head: string, extra: Record<string, unknown> = {}) {
  return { number: prNumber, isDraft: false, headRefOid: head, statusCheckRollup: GREEN, isCrossRepository: false,
    author: { login: "a11ign-ai-workers" }, comments: [], labels: [{ name: "session:worker-judge" }], ...extra };
}

test("#2365 `readPrs` asks for `reviews` -- not `latestReviews`, whose commit oid is empty -- on the one list call", () => {
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  assert.equal(calls.length, 1);
  const fields = new Set(calls[0][calls[0].indexOf("--json") + 1].split(","));
  assert.ok(fields.has("reviews"));
  assert.ok(!fields.has("latestReviews"));
});
