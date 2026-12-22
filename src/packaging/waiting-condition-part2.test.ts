/**
 * Split out of `src/packaging/waiting-condition.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { answerGivenOrders } from "../work-gate/causes/rows-answers.ts";
import { decide } from "../work-gate/tick/tick-decisions-and-flags.ts";

import {
  T0, answeredTimeline, claimedRow, live, ndjson,
} from "./waiting-condition.test.support.ts";

test("a claimed row not touched inside the window is never read, and a refused read is no order", () => {
  let calls = 0;
  const counting = (() => { calls += 1; return ndjson(answeredTimeline)(); }) as never;
  const stale = { ...claimedRow(3566, "worker-3566"), updatedAt: "2026-10-05T01:00:00Z" };
  assert.deepEqual(answerGivenOrders([stale], counting, T0, live("worker-3566")), []);
  assert.equal(calls, 0, "removing a label writes `updatedAt`, so a quiet row costs no call");
  assert.deepEqual(answerGivenOrders([claimedRow(3566, "worker-3566")], (() => { throw new Error("HTTP 502"); }) as never, T0, live("worker-3566")), []);
  assert.equal(answerGivenOrders([claimedRow(3566, "worker-3566")], counting, T0, live("worker-3566")).length, 1);
  assert.equal(calls, 1, "and the touched row pays exactly one");
});

test("`decide` delivers the order ahead of any offer of new work, and with none given it adds nothing", () => {
  const [order] = answerGivenOrders([claimedRow(3566, "worker-3566")], ndjson(answeredTimeline) as never, T0, live("worker-3566"));
  const base = { prs: [], readyRows: [] };
  assert.ok((decide({ ...base, answerGiven: [order] } as never) as { cause: string }[]).some((o) => o.cause === "answer-given"));
  assert.ok(!(decide(base as never) as { cause: string }[]).some((o) => o.cause === "answer-given"));
});
