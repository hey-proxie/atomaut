import assert from "node:assert/strict";
import { describe } from "node:test";

import { present } from "../../lib/present.ts";
import { ACKNOWLEDGEMENT, CHAIRMAN_SENDER, FALLBACK_RECIPIENT, notReached, PASSED_REFUSED, PASSED_SEAT_ABSENT, RECIPIENT } from "../converse.ts";
import { asWritten } from "../ledger/ledger.ts";
import { converseLineOf, harness, kitFor } from "./converse-fixture.test.support.ts";
import type { CaseKit } from "./converse-fixture.test.support.types.ts";
import { CEO_FREE, chairmanUpdate, IDLE_ROSTER, ROSTER, WITHOUT_LIAISON } from "./converse-fixture/chairman-and-seats.test.support.ts";
import { plain } from "./converse-fixture/chairman-words.test.support.ts";
import { fillQueue } from "./converse-fixture/queue-file.test.support.ts";
import { DEEP, delivered, fakeQueue, NOT_QUEUED_PREFIX, realQueue } from "./converse-fixture/queue-ports.test.support.ts";
import type { PromptOrder } from "./converse-fixture/queue-ports.test.support.types.ts";
import { skipReason } from "./converse-fixture/real-queue-modules.test.support.ts";
import { SOURCE_LINE } from "./order-text.ts";

/**
 * Orders that went with a caution, a dispatch that throws, and a button's order to an idle seat.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.queue the queue port the cases drive
 */
function promptingEdgeCases({ test, queue }: CaseKit): void {
  test("done-when 7: an order that WENT and came back with a caution (a refused /clear: REFUSED, and no queue prefix) is delivered, and is NOT sent again to ceo", async () => {
    const cautious = { ...queue, promptOrQueue: (order: PromptOrder) => { delivered.push({ label: order.label, text: order.text }); process.stderr.write("`/clear` was refused; the order went on a full context\n"); return queue.EXIT.REFUSED; } };
    const run = harness({ queue: cautious, roster: IDLE_ROSTER });
    const result = await run.converse.forward(run.accept(chairmanUpdate(34)));
    assert.equal(result.outcome, "delivered");
    assert.deepEqual(run.delivered().map((sent) => sent.label), [RECIPIENT], "once, to the liaison: a second send to ceo would be the duplicate");
  });

  test("done-when 7: a dispatch that THROWS (herdr missing or hung) is a refusal, never a crash: ceo is tried, and when both fail he is told so and the ledger says refused", async () => {
    const broken = { ...queue, promptOrQueue: () => { throw new Error("spawn herdr ENOENT"); } };
    const run = harness({ queue: broken, roster: IDLE_ROSTER });
    const result = await run.converse.forward(run.accept(chairmanUpdate(35)));
    assert.equal(result.outcome, "refused");
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, notReached()]);
    const line = converseLineOf(run.ledgerLines());
    assert.deepEqual([line.verdict, asWritten(line).delivery, present(line.refusals, "the refusals of the line").length], ["refused", null, 2]);
    assert.match(present(line.refusals, "the refusals of the line")[0], /spawn herdr ENOENT/);
  });

  test("done-when 7: a button's order to an idle liaison is delivered at once (`say` says so, `queued` means somebody took it), and to a busy one is queued", async () => {
    const idle = harness({ queue, roster: IDLE_ROSTER });
    const sent = await idle.converse.orderLiaison({ text: "explain", messageRef: "601" });
    assert.deepEqual([sent.queued, sent.say, sent.handoff, sent.taker], [true, "delivered to liaison", null, RECIPIENT]);
    assert.deepEqual([idle.delivered().length, idle.queued().length], [1, 0]);
    const busy = harness({ queue });
    const held = await busy.converse.orderLiaison({ text: "explain", messageRef: "602" });
    assert.deepEqual([held.queued, held.taker, busy.delivered().length, busy.queued().length], [true, RECIPIENT, 0, 1]);
    assert.match(held.say, /^queued for liaison, handoff /);
  });
}

/**
 * An idle seat is prompted at once; a busy liaison waits in its queue.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 */
function promptingSeats({ test, ready }: CaseKit): void {
  test("done-when 7, the CONTROL: a BUSY liaison is queued for, nothing is typed into it, and the ledger says `queued`", async () => {
    const run = ready();
    const result = await run.converse.forward(run.accept(chairmanUpdate(30)));
    assert.equal(result.outcome, "queued");
    assert.deepEqual(run.delivered(), [], "nothing was typed into a seat that is mid-turn");
    assert.deepEqual(run.queued().map((entry) => entry.session), [RECIPIENT]);
    const line = converseLineOf(run.ledgerLines());
    assert.deepEqual([line.verdict, line.delivery, line.taker], ["queued", "queued", RECIPIENT]);
  });

  test("done-when 7: an IDLE liaison is prompted AT ONCE: one prompt typed with its provenance, nothing queued, and the ledger says `delivered` with no handoff", async () => {
    const run = ready({ roster: IDLE_ROSTER });
    const result = await run.converse.forward(run.accept(chairmanUpdate(31)));
    assert.equal(result.outcome, "delivered");
    assert.equal(result.handoff, null, "a direct delivery leaves no queue entry");
    assert.deepEqual(run.queued(), [], "nothing waits");
    const [sent, ...others] = run.delivered();
    assert.deepEqual(others, [], "one prompt");
    assert.equal(sent.label, RECIPIENT);
    for (const line of [SOURCE_LINE, "Telegram message: 131 (update 31)", "why did the merge queue stall?", CHAIRMAN_SENDER]) assert.ok(sent.text.includes(line), `the prompt carries ${JSON.stringify(line)}`);
    assert.deepEqual(run.events.filter((event) => !event.startsWith("send")), ["dispatch"]);
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT], "the chairman is told nothing more: the liaison took it");
    const line = converseLineOf(run.ledgerLines());
    assert.deepEqual([line.verdict, line.delivery, line.taker, asWritten(line).handoff, line.refusals], ["delivered", "delivered", RECIPIENT, null, []]);
    assert.ok(!JSON.stringify(line).includes("merge queue stall"), "the ledger holds refs and a verdict, never the words");
  });

  test("done-when 7: a seat the roster does not list still falls back to ceo, and an IDLE ceo is prompted at once, with the line saying why", async () => {
    const run = ready({ roster: IDLE_ROSTER.filter((agent) => agent.label !== RECIPIENT) });
    const result = await run.converse.forward(run.accept(chairmanUpdate(32)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.deepEqual(run.queued(), []);
    const [sent] = run.delivered();
    assert.equal(sent.label, FALLBACK_RECIPIENT);
    assert.ok(sent.text.includes(`It came to you, ${FALLBACK_RECIPIENT}, and not to the ${RECIPIENT}, because the ${RECIPIENT}'s queue refused it: ${NOT_QUEUED_PREFIX}`));
    const line = converseLineOf(run.ledgerLines());
    assert.deepEqual([line.verdict, line.delivery, line.taker, asWritten(line).handoff], ["rerouted-to-ceo", "delivered", FALLBACK_RECIPIENT, null]);
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, PASSED_SEAT_ABSENT]);
  });

  test("done-when 7: a busy liaison with a FULL inbox and an idle ceo: ceo is prompted at once and the liaison's queue is no deeper", async () => {
    const run = ready({ roster: [{ label: RECIPIENT, status: "working" }, { label: FALLBACK_RECIPIENT, status: "idle" }] });
    fillQueue(run.queuePath, DEEP);
    const result = await run.converse.forward(run.accept(chairmanUpdate(33)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.equal(run.queued().length, DEEP);
    assert.deepEqual(run.delivered().map((sent) => sent.label), [FALLBACK_RECIPIENT]);
  });
}

/**
 * A button's order to the liaison when its queue refuses, and the unverified cases.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 * @param kit.queue the queue port the cases drive
 */
function buttonOrders({ test, ready, queue }: CaseKit): void {
  test("done-when 3: a button's order the liaison's queue refuses (seat absent, or inbox full) is typed into an idle ceo with the reason, and the chairman's line is plain; the control above queues for the liaison", async () => {
    const absent = ready({ roster: WITHOUT_LIAISON });
    const rerouted = await absent.converse.orderLiaison({ text: "x", messageRef: "501" });
    assert.deepEqual([rerouted.queued, rerouted.taker, rerouted.told], [true, FALLBACK_RECIPIENT, PASSED_SEAT_ABSENT]);
    const [sent] = absent.delivered();
    assert.equal(sent.label, FALLBACK_RECIPIENT);
    assert.deepEqual([rerouted.handoff, rerouted.say], [null, "delivered to ceo"]);
    assert.ok(sent.text.includes("Telegram message: 501 (a button press)") && sent.text.includes(`because the ${RECIPIENT}'s queue refused it: NOT PROMPTED`));
    assert.ok(sent.text.includes("\n\nx"), "the words come after what is said about them");
    assert.ok(rerouted.told);
    plain(rerouted.told);

    const full = ready({ roster: CEO_FREE });
    fillQueue(full.queuePath, DEEP);
    const second = await full.converse.orderLiaison({ text: "x", messageRef: "501" });
    assert.deepEqual([second.queued, second.taker, second.told], [true, FALLBACK_RECIPIENT, PASSED_REFUSED]);
    assert.equal(full.queued().filter((queued) => queued.session === RECIPIENT).length, DEEP, "the liaison's queue is no deeper");

    const control = await ready({ roster: ROSTER }).converse.orderLiaison({ text: "x", messageRef: "501" });
    assert.deepEqual([control.queued, control.taker, control.told], [true, RECIPIENT, null]);
  });

  test("done-when 3: a button's order neither queue takes is not queued and carries no plain-words claim of delivery; `say` is the ledger's and `told` is null", async () => {
    const neither = ready({ roster: [{ label: "worker-7", status: "idle" }] });
    const lost = await neither.converse.orderLiaison({ text: "x", messageRef: "501" });
    assert.deepEqual([lost.queued, lost.taker, lost.told, lost.handoff], [false, null, null, null]);
    assert.match(lost.say, /^not delivered: NOT PROMPTED, AND NOT QUEUED: .* \| NOT PROMPTED, AND NOT QUEUED: /);
    assert.equal(neither.queued().length, 0);
  });

  test("a queue that says QUEUED and holds nothing is not an order anybody has: both unverified is not delivered", async () => {
    const run = harness({ queue: { ...queue, promptOrQueue: () => queue.EXIT.QUEUED }, roster: ROSTER });
    const result = await run.converse.orderLiaison({ text: "x", messageRef: "501" });
    assert.equal(result.queued, false);
    assert.match(result.say, /^not delivered: .*not in the queue file/);
  });

  test("a message neither queue holds (both say QUEUED, neither entry is there) is told as not delivered, and the outcome is `unverified`", async () => {
    const run = harness({ queue: { ...queue, promptOrQueue: () => queue.EXIT.QUEUED } });
    const result = await run.converse.forward(run.accept(chairmanUpdate(7)));
    assert.equal(result.outcome, "unverified");
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, notReached()]);
    const line = present(converseLineOf(run.ledgerLines()), "the converse line");
    assert.equal(asWritten(line).handoff, null);
  });
}

describe("fake queue port", () => {

  const kit = kitFor(fakeQueue, "fake", false);

  promptingSeats(kit);

  promptingEdgeCases(kit);

  buttonOrders(kit);

});

describe("real queue (prompt-session.ts)", () => {

  const kit = kitFor(realQueue, "real", skipReason);

  promptingSeats(kit);

  promptingEdgeCases(kit);

  buttonOrders(kit);

});
