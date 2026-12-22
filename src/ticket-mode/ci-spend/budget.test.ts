// no-token: none -- pure decisions over numbers
// A11-261: when a ticket's CI passes its budget the worker is warned once; at twice the budget, and at each further whole budget, the run is held; a budget of 0 is none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetState, budgetStep, DEFAULT_CI_BUDGET_MINUTES, HOLD_GAP_MS, holdDue, holdReason, warnPrompt } from "./budget.ts";

test("A11-261: the default budget is 300 weighted minutes", () => {
  assert.equal(DEFAULT_CI_BUDGET_MINUTES, 300);
});

test("A11-261: nothing is done at or under the budget; past it the worker is warned, once", () => {
  assert.deepEqual(budgetStep(299, 300, undefined), { kind: "none" });
  assert.deepEqual(budgetStep(300, 300, undefined), { kind: "none" }, "the budget itself is not past it");
  assert.deepEqual(budgetStep(301, 300, undefined), { kind: "warn" });
  assert.deepEqual(budgetStep(599, 300, undefined), { kind: "warn" });
  assert.deepEqual(budgetStep(450, 300, { warned: 301 }), { kind: "none" }, "already warned");
});

test("A11-261: at twice the budget the run is held, and the hold stands for the warning that was never sent", () => {
  assert.deepEqual(budgetStep(600, 300, undefined), { kind: "hold", multiple: 2 });
  assert.deepEqual(budgetStep(1200, 300, undefined), { kind: "hold", multiple: 4 }, "a ticket first read far past the budget is held at its multiple");
  assert.deepEqual(budgetStep(650, 300, { warned: 310 }), { kind: "hold", multiple: 2 });
});

test("A11-261: a held ticket is held again at each further whole budget, and not before", () => {
  assert.deepEqual(budgetStep(899, 300, { warned: 310, held: 2 }), { kind: "none" });
  assert.deepEqual(budgetStep(900, 300, { warned: 310, held: 2 }), { kind: "hold", multiple: 3 });
  assert.deepEqual(budgetStep(1250, 300, { warned: 310, held: 3 }), { kind: "hold", multiple: 4 });
  assert.deepEqual(budgetStep(1250, 300, { warned: 310, held: 4 }), { kind: "none" });
});

test("A11-261: a budget of 0 never warns or holds", () => {
  for (const weighted of [0, 1, 300, 600, 100_000]) assert.deepEqual(budgetStep(weighted, 0, undefined), { kind: "none" }, String(weighted));
});

test("A11-261: the card's state is ok under the budget, over it, and held at twice it; a budget of 0 is always ok", () => {
  assert.deepEqual([0, 300, 301, 599, 600, 900].map((weighted) => budgetState(weighted, 300)), ["ok", "ok", "over", "over", "held", "held"]);
  assert.equal(budgetState(5000, 0), "ok");
});

test("A11-261: the warning is one line that names the total, the budget and where the board holds the run", () => {
  const line = warnPrompt(310, 300);
  assert.equal(line, "CI budget: this ticket has run ~310 weighted CI minutes of its 300. Run the tests locally and batch your fixes into one push; at 600 the board holds this run.");
  assert.ok(!line.includes("\n"), "a new line typed into a pane would submit it early");
});

test("A11-261: the hold's reason names the total and the multiple of the budget", () => {
  assert.equal(holdReason(640, 300, 2), "Held: CI ~640 min, over twice this ticket's budget of 300");
  assert.equal(holdReason(940, 300, 3), "Held: CI ~940 min, over 3 times this ticket's budget of 300");
});

test("HEY-122: a hold is due once the history is read, when jobs started since it and since the last hold reach a further multiple, and half an hour after that hold", () => {
  const READ = Date.UTC(2026, 9, 25, 10, 0, 0);
  const HELD = READ + 60_000;
  const run = (startedAt: number, minutes: number, createdAt = startedAt) => ({
    id: startedAt, headSha: `head-${startedAt}`, status: "completed" as const, createdAt: new Date(createdAt).toISOString(),
    jobs: [{ labels: ["ubuntu-latest"], startedAt: new Date(startedAt).toISOString(), completedAt: new Date(startedAt + minutes * 60_000).toISOString() }],
  });
  const read = { historyReadAt: READ };
  const held = { historyReadAt: READ, heldAt: HELD };
  const after = HELD + HOLD_GAP_MS;
  const figures = { pushes: 1, jobs: 1, weighted: 19 };
  const total = { runs: { 1: { attempt: 1, through: READ } }, heads: ["a"], since: 0, newer: { since: READ, weighted: 0 }, ticket: figures, run: figures };
  const totalled = { historyReadAt: READ, total };
  const reached = { historyReadAt: READ, heldAt: HELD, total: { ...total, newer: { since: HELD, weighted: 5 }, ticket: { ...figures, weighted: 30 } } };
  const rows = [
    ["no record", undefined, [run(READ + 1000, 20)], HELD, "unread"],
    ["history not read", { warned: 1 }, [run(READ + 1000, 20)], HELD, "unread"],
    ["only jobs from before the read", read, [run(READ - 1000, 20)], HELD, "backfill"],
    ["a job started as the read began", read, [run(READ, 20)], HELD, "backfill"],
    ["a job started since the read", read, [run(READ + 1000, 20)], HELD, "due"],
    ["a job started since the read, in a run created before it (a re-run)", read, [run(READ + 1000, 20, READ - 1000)], HELD, "due"],
    ["a job started before the read, in a run created since", read, [run(READ - 1000, 20, READ + 1000)], HELD, "backfill"],
    ["old jobs reach the multiple, a small new one adds to it", read, [run(READ - 1000, 60), run(READ + 1000, 1)], HELD, "backfill"],
    ["a new job takes old ones past a multiple", read, [run(READ - 1000, 19), run(READ + 1000, 1)], HELD, "due"],
    ["a new job takes a kept total past a multiple (HEY-274)", totalled, [run(READ + 1000, 1)], HELD, "due"],
    ["a kept total alone is old CI (HEY-274)", totalled, [], HELD, "backfill"],
    ["the kept total's own jobs since the last hold took it past a multiple (HEY-274)", reached, [], after, "due"],
    ["a hold since the total was made leaves nothing new in it (HEY-274)", { ...reached, heldAt: HELD + 1 }, [], after + 1, "backfill"],
    ["only jobs from before the last hold", held, [run(HELD - 1000, 30)], after, "backfill"],
    ["a job since the hold, inside the gap", held, [run(HELD - 1000, 20), run(HELD + 1000, 10)], after - 1, "gap"],
    ["a job since the hold, after the gap", held, [run(HELD - 1000, 20), run(HELD + 1000, 10)], after, "due"],
  ] as const;
  for (const [name, record, runs, now, expected] of rows) assert.equal(holdDue(record, runs, { budget: 10, now }), expected, name);
  assert.equal(HOLD_GAP_MS, 30 * 60_000);
});

test("HEY-122: a multiple held against another budget counts in the minutes it stood for, so a raised budget holds at twice the new one", () => {
  const held = { warned: 310, held: 4, heldBudget: 300 };
  assert.deepEqual(budgetStep(1999, 1000, held), { kind: "none" });
  assert.deepEqual(budgetStep(2000, 1000, held), { kind: "hold", multiple: 2 });
  assert.deepEqual(budgetStep(1499, 300, held), { kind: "none" }, "the budget it was held against reads as before");
  assert.deepEqual(budgetStep(700, 100, held), { kind: "none" }, "lowered: 1200 minutes were held for, which is 12 times 100");
  assert.deepEqual(budgetStep(1300, 100, held), { kind: "hold", multiple: 13 });
});

test("HEY-122: a ticket whose multiple was taken as held without a warning is still warned", () => {
  assert.deepEqual(budgetStep(900, 300, { held: 3 }), { kind: "warn" });
});

test("HEY-122: the warning names no hold for an advisory ticket, and past twice the budget names the next total that holds", () => {
  assert.equal(warnPrompt(310, 300, { advisory: true }), "CI budget: this ticket has run ~310 weighted CI minutes of its 300. Run the tests locally and batch your fixes into one push.");
  assert.match(warnPrompt(900, 300), /; at 1200 the board holds this run\.$/);
});
