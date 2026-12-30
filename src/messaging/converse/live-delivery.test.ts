import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test as skippableTest, test } from "node:test";

import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, writeAccountLimits } from "../../accounts/account-limit.ts";
import { CANARY_STATE_FILE, emptyCanaryState } from "../../ticket-mode/seat-prompt/canary-state.ts";
import type { FlagRecord } from "../../ticket-mode/seat-prompt/canary-state.types.ts";
import { FALLBACK_RECIPIENT, RECIPIENT } from "../converse.ts";
import { harness } from "./converse-fixture.test.support.ts";
import { chairmanUpdate, IDLE_ROSTER, ROSTER, WITHOUT_LIAISON } from "./converse-fixture/chairman-and-seats.test.support.ts";
import { fakeQueue, realQueue } from "./converse-fixture/queue-ports.test.support.ts";
import type { PromptOrder } from "./converse-fixture/queue-ports.test.support.types.ts";
import { skipReason } from "./converse-fixture/real-queue-modules.test.support.ts";

describe("real queue (prompt-session.ts)", () => {

  skippableTest("HEY-69: with live delivery on, a message for a working liaison is typed into its seat, and nothing is queued", { skip: skipReason }, async () => {
    const run = harness({ queue: realQueue, roster: ROSTER, live: [RECIPIENT] });
    const result = await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.equal(result.outcome, "delivered");
    assert.deepEqual(run.delivered().map((sent) => sent.label), [RECIPIENT]);
    assert.deepEqual(run.queued(), []);
  });

  skippableTest("HEY-79: during the account's Claude pause a message for the liaison is queued and not typed, whether it is idle or live", { skip: skipReason }, async () => {
    for (const roster of [IDLE_ROSTER, ROSTER]) await assertHeldByPause(harness({ queue: realQueue, roster, live: [RECIPIENT] }));
  });

});

/** Records a pause beside the queue of `run`, flag on, then forwards a message: it must be queued for the liaison with nothing typed. */
async function assertHeldByPause(run: ReturnType<typeof harness>): Promise<void> {
  const directory = dirname(run.queuePath);
  mkdirSync(directory, { recursive: true });
  const on: FlagRecord = { on: true, signals: [], onAt: null, verdict: null, decidedAt: null, readings: [], incident: null };
  writeFileSync(join(directory, CANARY_STATE_FILE), JSON.stringify({ ...emptyCanaryState(), flags: { [ACCOUNT_LIMIT_FLAG]: on } }));
  writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [homedir()]: { limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "You've hit your session limit" } });
  const result = await run.converse.forward(run.accept(chairmanUpdate(1)));
  assert.equal(result.outcome, "queued");
  assert.deepEqual(run.delivered(), []);
  assert.deepEqual(run.queued().map((entry) => entry.session), [RECIPIENT]);
}

/** The fake queue, with each order's `live` and each drain it was asked for recorded. */
function liveRecording() {
  const asked: [string, boolean | undefined][] = [];
  const drains: [string, string][] = [];
  const untils: (AbortSignal | undefined)[] = [];
  const queue = {
    ...fakeQueue,
    promptOrQueue: (order: PromptOrder) => { asked.push([order.label, order.live]); return fakeQueue.promptOrQueue(order); },
    drainWhenFree: (recipient: string, path: string, until?: AbortSignal) => { drains.push([recipient, path]); untils.push(until); },
  };
  return { queue, asked, drains, untils };
}

describe("HEY-69: who is typed into while working, and what is drained when it is queued", () => {
  test("with `live` naming the liaison, the queue is told `live` for the liaison and not for ceo", async () => {
    const seen = liveRecording();
    const run = harness({ queue: seen.queue, roster: WITHOUT_LIAISON, live: [RECIPIENT] });
    await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.deepEqual(seen.asked, [[RECIPIENT, true], [FALLBACK_RECIPIENT, false]]);
    assert.deepEqual(seen.drains, [], "ceo's queued message is left to the tick");
  });

  test("without it, `live` is false for both", async () => {
    const seen = liveRecording();
    const run = harness({ queue: seen.queue, roster: WITHOUT_LIAISON });
    await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.deepEqual(seen.asked, [[RECIPIENT, false], [FALLBACK_RECIPIENT, false]]);
  });

  test("a try at what is queued asks for the liaison's drain, with no message", async () => {
    const seen = liveRecording();
    const run = harness({ queue: seen.queue, roster: ROSTER });
    await run.converse.deliverQueued();
    assert.deepEqual(seen.drains.map(([recipient]) => recipient), [RECIPIENT]);
    assert.deepEqual(seen.asked, []);
  });

  test("a message queued for the liaison asks for its drain once, at the queue it was written to", async () => {
    const seen = liveRecording();
    const run = harness({ queue: seen.queue, roster: ROSTER });
    const result = await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.equal(result.outcome, "queued");
    assert.deepEqual(seen.drains, [[RECIPIENT, run.queuePath]]);
  });

  test("the drain is told when to give up, by the module's `until`", async () => {
    const seen = liveRecording();
    const { signal } = new AbortController();
    const run = harness({ queue: seen.queue, roster: ROSTER, until: signal });
    await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.deepEqual(seen.untils, [signal]);
  });

  test("a message typed into an idle liaison asks for no drain", async () => {
    const seen = liveRecording();
    const run = harness({ queue: seen.queue, roster: IDLE_ROSTER });
    const result = await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.equal(result.outcome, "delivered");
    assert.deepEqual(seen.drains, []);
  });
});
