/** What the board keeps of a competition as a run goes on: its rounds, retries, records, slots and briefs. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { outcomeSubjectOf } from "../../outcomes/round-end.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { carriedFields } from "../../queue/queue-entries-and-outcomes/carried-fields.ts";
import { slotsHeld } from "../../queue/queue-transitions.ts";
import { queueOf, run } from "../../stalls/stall-cases.test.support.ts";
import { batchPlanBriefText } from "../../worker-files/plan-brief/batch-brief.ts";
import type { BatchBriefInputs } from "../../worker-files/plan-brief/batch-brief.types.ts";
import type { Competed } from "./board.types.ts";
import { STRATEGY_RULE } from "./brief-text.ts";

const COMPETITION: Competed = { step: 1, folder: "/f", result: "winner", usd: 2, tokens: 3, ms: 4 };
const COST = { result: "winner", usd: 2, tokens: 3, ms: 4 };

test("HEY-641: a round made from a run keeps its competition", () => {
  assert.deepEqual(carriedFields({ competition: COMPETITION }).competition, COMPETITION);
  assert.equal("competition" in carriedFields({}), false);
});

const costOn = (over: Record<string, unknown>) => outcomeSubjectOf(run("A11-1", "running", over)).competition;

test("HEY-641: the outcome record of a run carries its competition's cost once, and only for the step that competed", () => {
  assert.deepEqual(costOn({ competition: COMPETITION }), COST);
  assert.equal(costOn({ competition: { ...COMPETITION, isCounted: true } }), undefined);
  assert.equal(costOn({ competition: { ...COMPETITION, step: 2 } }), undefined);
  assert.deepEqual(costOn({ competition: { ...COMPETITION, step: 2 }, steps: [{ step: 1 }] }), COST);
});

test("HEY-641: a retry of a run that no record holds yet leaves its cost to be recorded", () => {
  const queue = queueOf([run("A11-1", "finished", { outcome: { kind: "crashed" }, competition: COMPETITION })]);
  assert.deepEqual(retry(queue, "A11-1", { now: 9 }).entries[0].competition, COMPETITION);
});

test("HEY-641: a competing run and a running one hold a slot each", () => {
  const competing = { step: 1, folder: "/f", since: 0, starts: 1, doing: "building" };
  const runs = [run("A11-1", "queued", { competing }), run("A11-2", "running"), run("A11-3", "queued")];
  assert.equal(slotsHeld(queueOf(runs)), 2);
});

test("HEY-641: the planner of a batch is offered the strategy line only while the board can build twice", () => {
  const brief = { tickets: [{ ticket: { key: "A11-1", title: "t", description: "" }, attachments: [], parent: null }], runDir: "/r", planDir: "/r/plan", clones: {}, run: "x" } as unknown as BatchBriefInputs;
  assert.equal(batchPlanBriefText({ ...brief, competitive: true }).includes(STRATEGY_RULE), true);
  assert.equal(batchPlanBriefText(brief).includes(STRATEGY_RULE), false);
});
