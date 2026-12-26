// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Reviewer orders by head and patch: a green pull request's review at its head, a patch equal across heads, and a comment-only verdict. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { patchIdOfDiff } from "../../review/review-verdict.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { readCommitShas, readPatchId, withPatchIds } from "../../work-gate/causes/pr-reviews.ts";
import { readPrs, GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { seedWorld, noGh, GREEN, RED, decide } from "./gate-builders-fixture.ts";
import type { DecidedOrder } from "./index.types.ts";
import type { CommentOnlyOptions, PatchedPullRequest, PatchIdsField } from "./reviewer-head-and-patch-orders.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const AUTHORED = "a".repeat(40);

const OTHER_AUTHORED = "d".repeat(40);

const MERGE_UI = "b".repeat(40);

const MERGE_SESSION = "c".repeat(40);

const PATCH_A = "1".repeat(64);

const PATCH_B = "2".repeat(64);

const patched = (ids: Record<string, string>) => ({ patchIds: ids });

const verdictAt = (n: number, oid: string, word: string) =>
  ({ body: `Review of #${n} at \`${oid.slice(0, 8)}\`, by \`reviewer\`: ${word}.` });

/** A green, NON-draft pull request -- the shape #2104 had -- with an optional commit chain attached. */
const DECLARED = { exact: ["a11ign-ai-workers"], pattern: [] };

const ordersFor = (pr: unknown) => decide({ prs: [pr], readyRows: [], identities: DECLARED }) as DecidedOrder[];

test("#2176 a green NON-DRAFT with no verdict at its head wakes its parity reviewer", () => {
  const orders = ordersFor(readyPr(9999, AUTHORED));
  assert.deepEqual(orders.map((o) => [o.session, o.cause]), [["reviewer-9999", "draft-awaiting-verdict"]]);
  assert.deepEqual(ordersFor(readyPr(9998, AUTHORED)).map((o) => o.session), ["reviewer-9998"],
    "`reviewer-<n>` for every n, exactly as for a draft");
  assert.match(orders[0].prompt, /Ready \(not a draft\) #9999/, "the wording must be true of the pull request");
  assert.doesNotMatch(orders[0].prompt, /Draft #/);
  assert.equal(ordersFor({ ...readyPr(9999, AUTHORED), isDraft: true }).length, 1);
});

test("#2176 a green NON-DRAFT carrying `not convinced` at head sends the rework to the session on its label", () => {
  const pr = readyPr(2104, AUTHORED, { comments: [verdictAt(2104, AUTHORED, "not convinced")] });
  const [order] = ordersFor(pr);
  assert.equal(order.cause, "verdict-not-convinced");
  assert.equal(order.session, "worker-judge", "the session named by the pull request's own label");
  assert.equal(order.causeKey, `worker-judge/verdict-not-convinced/pr-2104/${AUTHORED.slice(0, 8)}`);
  assert.deepEqual(ordersFor({ ...pr, isDraft: true }).map((o) => o.cause), ["verdict-not-convinced"],
    "exactly as the draft case does");
});

test("#2176 a green NON-DRAFT with a CONVINCED verdict produces NO order -- draft-convinced-not-ready stays draft-only", () => {
  const convinced = readyPr(2105, AUTHORED, { comments: [verdictAt(2105, AUTHORED, "convinced")] });
  assert.deepEqual(ordersFor(convinced), [], "already ready: there is nothing to flip");
  const refused = { ...convinced, comments: [verdictAt(2105, AUTHORED, "not convinced")] };
  assert.equal(ordersFor(refused).length, 1);
  assert.deepEqual(ordersFor({ ...convinced, isDraft: true }).map((o) => o.cause), ["draft-convinced-not-ready"]);
});

const ordersKeyOf = (pr: unknown) => ordersFor(pr)[0].causeKey;

test("#3045 a head with the same PATCH keeps the SAME causeKey, whoever pushed it; a changed patch moves it", () => {
  const base = ordersKeyOf(readyPr(2104, AUTHORED, patched({ [AUTHORED]: PATCH_A })));
  assert.match(base, new RegExp(`/pr-2104/${PATCH_A.slice(0, 8)}$`), "keyed on the patch id, not the head");
  const merged = readyPr(2104, MERGE_UI, patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_A }));
  assert.equal(ordersKeyOf(merged), base, "an update-branch is a new head with no new work");
  const rebased = readyPr(2104, MERGE_SESSION, patched({ [MERGE_SESSION]: PATCH_A }));
  assert.equal(ordersKeyOf(rebased), base, "a rebased head is read as the same work with NO ancestor in common");
  const resolved = readyPr(2104, MERGE_UI, patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_B }));
  assert.notEqual(ordersKeyOf(resolved), base, "a merge whose conflict resolution CHANGED the patch is new work");
  assert.match(ordersKeyOf(readyPr(2104, MERGE_UI)), new RegExp(`/pr-2104/${MERGE_UI.slice(0, 8)}$`));
});

test("#3045 #2104's shape: a verdict at an EARLIER head stands while the patch is equal, and not when it is not", () => {
  const same = patched({ [AUTHORED]: PATCH_A, [MERGE_SESSION]: PATCH_A });
  const refused = readyPr(2104, MERGE_SESSION, { ...same, comments: [verdictAt(2104, AUTHORED, "not convinced")] });
  const [order] = ordersFor(refused);
  assert.equal(order.cause, "verdict-not-convinced", "rework is owed, however many merges came after");
  assert.equal(order.causeKey, `worker-judge/verdict-not-convinced/pr-2104/${PATCH_A.slice(0, 8)}`);
  assert.equal(ordersFor({ ...refused, patchIds: { [AUTHORED]: PATCH_A, [MERGE_SESSION]: PATCH_B } })[0].cause, "draft-awaiting-verdict");
  assert.equal(ordersFor({ ...refused, patchIds: undefined })[0].cause, "draft-awaiting-verdict");
  const convincedAtEqualPatch = { ...same, comments: [verdictAt(2104, MERGE_UI, "convinced")],
    patchIds: { ...same.patchIds, [MERGE_UI]: PATCH_A } };
  assert.deepEqual(ordersFor(readyPr(2104, MERGE_SESSION, convincedAtEqualPatch)), []);
});

test("#3045 the reviewer's prompt says a verdict at an equal-patch head stands, and only when there is one", () => {
  const pr = readyPr(2104, MERGE_UI, patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_A }));
  assert.match(ordersFor(pr)[0].prompt, new RegExp(`patch \\(\`${PATCH_A.slice(0, 8)}\`\\) is the same at 2 heads`));
  const aloneAtHead = readyPr(2104, AUTHORED, patched({ [AUTHORED]: PATCH_A }));
  assert.doesNotMatch(ordersFor(aloneAtHead)[0].prompt, /is the same at/);
});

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

const approvalAt = (oid: string) => ({ state: "APPROVED", commit: { oid }, author: { login: "a11ign-bot" } });

/**
 * #2337's shape: green, ready, a convinced COMMENT at head, and `reviews` READ and empty.
 * @param options the pull request's number, head commit and further fields merged into it
 * @param options.n the pull request number
 * @param options.head the head commit the comment is at
 */
const commentOnly = ({ n = 9999, head = AUTHORED, ...extra }: CommentOnlyOptions = {}) =>
  readyPr(n, head, { comments: [verdictAt(n, head, "convinced")], reviews: [], reviewDecision: "REVIEW_REQUIRED", ...extra });

function readyPr(prNumber: number, head: string, extra: Record<string, unknown> = {}) {
  return { number: prNumber, isDraft: false, headRefOid: head, statusCheckRollup: GREEN, isCrossRepository: false,
    author: { login: "a11ign-ai-workers" }, comments: [], labels: [{ name: "session:worker-judge" }], ...extra };
}

const unreviewed = (pr: unknown) => ordersFor(pr).filter((o) => o.cause === "verdict-comment-unreviewed");

test("#2365 a green ready PR with a convinced COMMENT and no review at head orders its parity reviewer", () => {
  const [order, ...rest] = unreviewed(commentOnly({ n: 9999 }));
  assert.deepEqual(rest, []);
  assert.equal(order.session, "reviewer-9999", "`reviewer-<n>`");
  assert.equal(unreviewed(commentOnly({ n: 9998 }))[0].session, "reviewer-9998", "and for an even number too");
  assert.match(order.prompt, /pr-review-verdict/, "it must name the remedy");
  assert.match(order.prompt, /not a new review round/);
  assert.equal(order.causeKey, `reviewer-9999/verdict-comment-unreviewed/pr-9999/${AUTHORED.slice(0, 8)}`);
  assert.deepEqual(ordersFor(commentOnly({ n: 9999 })).map((o) => o.cause), ["verdict-comment-unreviewed"]);
});

test("#2365 the same pull request with an APPROVED review at head produces NO such order", () => {
  assert.equal(unreviewed(commentOnly()).length, 1);
  const approvedAtHead = [approvalAt(AUTHORED)];
  const approvedAtOtherHead = [approvalAt(OTHER_AUTHORED)];
  assert.deepEqual(unreviewed(commentOnly({ n: 9999, head: AUTHORED, reviews: approvedAtHead })), []);
  assert.equal(unreviewed(commentOnly({ n: 9999, head: AUTHORED, reviews: approvedAtOtherHead })).length, 1);
});

test("#2365 a PR-wide `reviewDecision: APPROVED` does not stand in for an approval AT this head (reviewer-2, #2388)", () => {
  const staleButApproved = commentOnly({ n: 9999, head: AUTHORED, reviewDecision: "APPROVED", reviews: [approvalAt(OTHER_AUTHORED)] });
  assert.equal(unreviewed(staleButApproved).length, 1, "the stale approval must not silence the order");
  assert.deepEqual(unreviewed({ ...staleButApproved, reviews: [approvalAt(AUTHORED)] }), []);
  assert.deepEqual(unreviewed({ ...staleButApproved, reviews: undefined }), []);
});

test("#2365 `not convinced` at head, a STALE head, and an UNREAD `reviews` field each produce NO such order", () => {
  const notConvinced = commentOnly({ n: 9999, head: AUTHORED, comments: [verdictAt(9999, AUTHORED, "not convinced")] });
  assert.deepEqual(unreviewed(notConvinced), [], "rework is `verdict-not-convinced`'s");
  assert.deepEqual(ordersFor(notConvinced).map((o) => o.cause).filter((c) => c !== "pr-review-blocked"),
    ["verdict-not-convinced"]);
  const stale = commentOnly({ n: 9999, head: AUTHORED, comments: [verdictAt(9999, OTHER_AUTHORED, "convinced")] });
  assert.deepEqual(unreviewed(stale), [], "a comment at a head that is not this one says nothing about it");
  assert.deepEqual(ordersFor(stale).map((o) => o.cause).filter((c) => c !== "pr-review-blocked"),
    ["draft-awaiting-verdict"], "the reviewer is asked afresh");
  const unread = { ...commentOnly(), reviews: undefined };
  assert.deepEqual(unreviewed(unread), [], "an absent field is UNREAD, never 'no review'");
});

test("#2365 a HELD or RED pull request is not asked", () => {
  assert.equal(unreviewed(commentOnly()).length, 1);
  const held = commentOnly({ n: 9999, head: AUTHORED, labels: [{ name: "session:worker-judge" }, { name: "hold:ceo" }] });
  assert.deepEqual(unreviewed(held), [], "held is not merging BY DECISION");
  assert.deepEqual(unreviewed(commentOnly({ n: 9999, head: AUTHORED, statusCheckRollup: [] })), []);
});

test("#2365 when both apply, a DRAFT's next act is `draft-convinced-not-ready`, and the ready PR gets this one", () => {
  const draft = commentOnly({ n: 9999, head: AUTHORED, isDraft: true });
  assert.deepEqual(ordersFor(draft).map((o) => o.cause), ["draft-convinced-not-ready"]);
  assert.deepEqual(ordersFor({ ...draft, isDraft: false }).map((o) => o.cause).filter((c) => c !== "pr-review-blocked"),
    ["verdict-comment-unreviewed"]);
});

test("#3045 #2365: a head with the same patch keeps the SAME causeKey; a changed patch moves it", () => {
  const keyOf = (pr: unknown) => unreviewed(pr)[0].causeKey;
  const base = keyOf(commentOnly({ n: 9999, head: AUTHORED, ...patched({ [AUTHORED]: PATCH_A }) }));
  const same = patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_A });
  const merged = commentOnly({ n: 9999, head: MERGE_UI, ...same, comments: [verdictAt(9999, AUTHORED, "convinced")] });
  assert.equal(keyOf(merged), base, "update-branch is a new head with no new work");
  assert.deepEqual(unreviewed({ ...merged, reviews: [approvalAt(AUTHORED)] }), []);
  const changed = commentOnly({ n: 9999, head: OTHER_AUTHORED, comments: [verdictAt(9999, OTHER_AUTHORED, "convinced")],
    patchIds: { [AUTHORED]: PATCH_A, [OTHER_AUTHORED]: PATCH_B } });
  assert.notEqual(keyOf(changed), base, "THE CONTROL: without it the equalities above are a constant");
  assert.equal(unreviewed({ ...changed, reviews: [approvalAt(AUTHORED)] }).length, 1);
});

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
