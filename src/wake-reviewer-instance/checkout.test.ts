/**
 * #2401 and #2827: a reviewer instance's review checkout, prepared before its pane opens, re-pointed on a push, removed with
 * the instance, and recorded in the removal log.
 */
import { fakeCheckout, headOf, REVIEW_ROOT } from "./reviewer-instance-fixture.ts";

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { reviewCheckoutPath } from "../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { prepareReviewCheckoutAsync } from "../ticket-mode/reviewer-gate/reviewer-start-async/checkout.ts";
import { removeReviewCheckoutAsync } from "../ticket-mode/reviewer-gate/reviewer-start-async/removal.ts";
import { REMOVAL_LOG_ENV } from "../worktree/worktree-removal.ts";
import type { Events } from "./reviewer-instance-fixture.types.ts";

test("#2401 (7d): `prepareReviewCheckout` and `removeReviewCheckout` are a pair -- what one makes the other removes, "
  + "including the private ref, and a tree that is already gone is done", async () => {
  const co = fakeCheckout();
  const made = await prepareReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams });
  assert.deepEqual(made, { path: `${REVIEW_ROOT}/reviewer-7`, head: headOf(7) });
  assert.equal(co.refs.has(7), true);
  assert.equal(await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams }), null);
  assert.deepEqual([co.trees.size, co.refs.has(7)], [0, false]);
  assert.equal(await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams }), null, "twice is still done");
  const stuck = fakeCheckout({ failRemove: true });
  await prepareReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...stuck.seams });
  assert.match(String(await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...stuck.seams })), /could not remove \/reviews-root\/reviewer-7 \(fatal: cannot remove: locked\)/);
});

/**
 * The removal log's lines, parsed; `[]` when nothing was ever written.
 * @param file the removal log's path
 */
const removalLines = (file: string): Record<string, unknown>[] =>
  existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];

test("#2827 (done-when 1, 2): `removeReviewCheckout` WRITES THE REMOVAL LOG -- `removing` BEFORE the delete, `removed` after, "
  + "naming the path, the caller and the reason, and nothing when the tree is already gone", async () => {
  const events: Events = [];
  const co = fakeCheckout({ events });
  const lines: Record<string, unknown>[] = [];
  const record = (line: Record<string, unknown>) => { events.push(`record ${line.event}`); lines.push(line); };
  await prepareReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams });
  assert.equal(await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams, record }), null);
  assert.deepEqual(lines, ["removing", "removed"].map((event) => ({ event, path: `${REVIEW_ROOT}/reviewer-7`,
    caller: "removeReviewCheckout", reason: "the reviewer instance reviewer-7 ended (#2401)" })));
  const at = (needle: string) => events.findIndex((event) => event.includes(needle));
  assert.ok(at("record removing") < at("worktree remove") && at("worktree remove") < at("record removed"),
    `the line is written BEFORE the delete and the outcome after it: ${events.join(" | ")}`);
  lines.length = 0;
  assert.equal(await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams, record }), null);
  assert.deepEqual(lines, [], "a tree that is already gone is not a removal, so it writes no line");
});

test("#2827 (done-when 1): a removal git refuses is recorded `failed` with its reason, and a LOG THAT CANNOT BE WRITTEN "
  + "REFUSES THE REMOVAL -- a delete nobody can see is the defect #2782 ended", async () => {
  const stuck = fakeCheckout({ failRemove: true });
  await prepareReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...stuck.seams });
  const lines: Record<string, unknown>[] = [];
  await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...stuck.seams, record: (line) => { lines.push(line); } });
  assert.deepEqual(lines.map((line) => [line.event, line.detail]), [["removing", undefined], ["failed", "fatal: cannot remove: locked"]]);

  const co = fakeCheckout();
  await prepareReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams });
  const refusal = await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", ...co.seams,
    record: () => { throw new Error("ENOSPC: no space left on device"); } });
  assert.match(String(refusal), /could not remove \/reviews-root\/reviewer-7 \(ENOSPC: no space left on device\)/);
  assert.deepEqual([co.trees.size, co.refs.has(7)], [1, true], "the tree and its ref are both still there");
});

test("#2827 (done-when 2): with NO seam, the default writes the line to the real log file `A11Y_WORKTREE_REMOVAL_LOG` names", async () => {
  const log = process.env[REMOVAL_LOG_ENV] as string;
  const before = removalLines(log).length;
  const co = fakeCheckout();
  await prepareReviewCheckoutAsync({ pr: 8, session: "reviewer-8", ...co.seams });
  assert.equal(await removeReviewCheckoutAsync({ pr: 8, session: "reviewer-8", ...co.seams }), null);
  const written = removalLines(log).slice(before);
  assert.deepEqual(written.map((line) => [line.event, line.path, line.caller]),
    [["removing", `${REVIEW_ROOT}/reviewer-8`, "removeReviewCheckout"], ["removed", `${REVIEW_ROOT}/reviewer-8`, "removeReviewCheckout"]]);
});

test("#2401 (7f): the path is named for the INSTANCE, so two pull requests can never share a tree", () => {
  assert.equal(reviewCheckoutPath("reviewer-7", "/r"), "/r/reviewer-7");
  assert.notEqual(reviewCheckoutPath("reviewer-7", "/r"), reviewCheckoutPath("reviewer-8", "/r"));
});
