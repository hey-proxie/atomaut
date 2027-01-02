/** What a retried run keeps of the competition it had. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { queueOf, run } from "../../stalls/stall-cases.test.support.ts";
import { retry } from "./queue-retry.ts";

const COMPETITION = { step: 1, folder: "/f", result: "winner", usd: 2, tokens: 3, ms: 4 };
const OUTCOME_RUN = { since: 1, rounds: [] };
const retried = (over: Record<string, unknown>) =>
  retry(queueOf([run("A11-1", "finished", { outcome: { kind: "crashed" }, competition: COMPETITION, outcomeRun: OUTCOME_RUN, ...over })]), "A11-1", { now: 9 }).entries[0].competition;

test("HEY-641: a review round tried again keeps the competition's cost in its record, and a new run does not count it twice", () => {
  assert.deepEqual(retried({ review: ["https://github.com/o/app/pull/1"] }), COMPETITION);
  assert.deepEqual(retried({}), { ...COMPETITION, isCounted: true });
});
