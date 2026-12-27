/** Decision rows and their owners, and finished epics: an epic whose children are all closed. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { ownerOf } from "../../work-gate/vocabulary.ts";
import { blockedWithoutReferent, blockedReferentOrders } from "../../work-gate/causes/rows-answers.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import type { OrderPrompt } from "./index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * A DECISION NOBODY CAN SEE IS NOT A DECISION -- the fourth instance of one defect.
 *
 *   `fleet-gated`  not the pool's | IS orchestrator's         -- #1770
 *   `blocked`      not startable  | a claim with no referent  -- #1780
 *   `epic`         not pickable   | nobody has FILED it       -- #1784
 *   `decision`     not startable  | SOMEONE OWES A DECISION   -- this
 *
 * MEASURED 2026-09-21: four `decision` rows open, NOT ONE visible to any cause. #1734 ("the gate can
 * only see GitHub objects") had sat unreachable for days while being cited repeatedly as awaiting a
 * ruling. #1817 was filed BY THIS SESSION for `ceo`, carrying `decision` + `lane:ceo` -- a label pair
 * that guaranteed `ceo` would never be told about it.
 * @param n the row's issue number
 * @param extra further label names the row carries
 */
const decisionRow = (n: number, ...extra: string[]) => ({ number: n, title: `row ${n}`,
  labels: [{ name: "backlog" }, { name: "decision" }, ...extra.map((name) => ({ name }))] });

test("a laned decision reaches its lane owner; an unlaned one reaches product-manager", () => {
  assert.equal(ownerOf(decisionRow(1817, "lane:ceo")), "ceo");
  assert.equal(ownerOf(decisionRow(1734)), "product-manager",
    "an UNOWNED decision is a filing gap, and lane labels are product-manager's brief");
  assert.equal(ownerOf({ number: 1, labels: [{ name: "backlog" }] }), null,
    "and an ordinary backlog row is still the pool's");
});

test("the comment-only option requires a `Not-before:` horizon", () => {
  const [order] = blockedReferentOrders([{ number: 1520, title: "rehearsal count",
    labels: [{ name: "blocked" }] }], [], "2026-09-21") as OrderPrompt[];
  for (const pattern of [/AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE\s+RE-CHECKED/, /NOT OPTIONAL/]) {
    assert.match(order.prompt, pattern);
  }
  assert.doesNotMatch(order.prompt, /DOES NOT STOP THIS BEING ASKED AGAIN/,
    "the old instruction told the org the loop was deliberate -- it must not survive");
});

test("an explained wait WITH a horizon goes quiet, and comes back once", () => {
  const explained = { number: 1520, labels: [{ name: "blocked" }],
    body: "Not-before: 2026-09-28\n\nwaits on the run count reaching 20" };
  assert.deepEqual(blockedWithoutReferent([explained], "2026-09-21"), [],
    "quiet while the horizon stands");
  assert.equal(blockedWithoutReferent([explained], "2026-09-28").length, 1,
    "and asked ONCE more when it passes -- an unexaminable wait is the kind that quietly becomes true");
});
