import assert from "node:assert/strict";
import { join } from "node:path";
import { describe } from "node:test";

import { ACKNOWLEDGEMENT, CHAIRMAN_SENDER, RECIPIENT } from "../converse.ts";
import { createInbound } from "../inbound.ts";
import { createLedger } from "../ledger/ledger.ts";
import { acceptedIfAny, CHAIRMAN, chairmanUpdate, converseLineOf, fakeQueue, harness, kitFor, OTHER_CHAIRMAN, realQueue, ROSTER, scratch, skipReason, START } from "./converse-fixture.test.support.ts";
import type { CaseKit } from "./converse-fixture.test.support.types.ts";
import { buttonOrderText, provenanceText, SOURCE_LINE } from "./order-text.ts";

/** A message the chairman wrote. */
const SAID = { kind: "message", messageId: 7, updateId: 3, userId: 1, chatId: 1, replyToMessageId: null, text: "the words" } as const;

/**
 * The provenance line the chairman's message is queued with.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.label the group's name, `fake` or `real`
 */
function provenanceCases({ test, label }: CaseKit): void {
  test(`${label}: provenanceText no longer tells the reader to avoid prompt:session (that is the liaison's brief, B3, and ceo is reached through it)`, () => {
    assert.ok(!/prompt:session/.test(provenanceText(SAID, START)));
  });

  test(`${label}: provenanceText names the source, the message, the time, and puts the chairman's words last`, () => {
    const text = provenanceText(SAID, START);
    assert.deepEqual(text.split("\n").slice(1, 4), [SOURCE_LINE, "Telegram message: 7 (update 3)", "Received: 2026-10-02T10:00:00.000Z"]);
    assert.ok(text.endsWith("\nthe words"));
  });
}

/**
 * What is not conversation, what is not accepted, and a button's order for the liaison.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 * @param kit.queue the queue port the cases drive
 */
function inboundAndPresses({ test, ready, queue }: CaseKit): void {
  test("a value `createInbound` did not mint for THIS chairman queues nothing and sends nothing", async () => {
    const run = ready();
    const minted = run.accept(chairmanUpdate(8));
    const forged = { kind: "message", updateId: 9, userId: 4242, chatId: 4242, messageId: 9, text: "x" };
    const other = createInbound({ ledger: createLedger({ path: join(scratch, "other.jsonl"), now: () => START }), chairman: OTHER_CHAIRMAN });
    const strangers = other.handle({ update_id: 1, message: { message_id: 1, from: { id: OTHER_CHAIRMAN.userId }, chat: { id: OTHER_CHAIRMAN.chatId, type: "private" }, text: "hi" } });
    for (const value of [forged, { ...minted }, structuredClone(minted), acceptedIfAny(strangers), null, undefined]) {
      const result = await run.converse.forward(value);
      assert.equal(result.outcome, "not-accepted");
    }
    assert.equal(run.queued().length, 0);
    assert.equal(run.provider.sent.length, 0);
  });

  test("a button press is not conversation: it is the answers path's, and nothing here queues it", async () => {
    const run = ready();
    const press = { update_id: 10, callback_query: { id: "cbq-1", from: { id: CHAIRMAN.userId }, data: "ans:A", message: { message_id: 5, chat: { id: CHAIRMAN.chatId, type: "private" } } } };
    const result = await run.converse.forward(run.accept(press));
    assert.equal(result.outcome, "not-conversation");
    assert.equal(run.queued().length, 0);
    assert.equal(run.provider.sent.length, 0);
  });

  test("a message that NAMES a worker, or ceo, still queues for the liaison only", async () => {
    const run = ready();
    const minted = run.accept(chairmanUpdate(11, { text: "worker-7 should take the next row, and tell reviewer-3 and ceo to look at it" }));
    await run.converse.forward(minted);
    const addressees = run.queued().map((entry) => entry.session);
    assert.deepEqual(addressees, ["liaison"]);
    assert.ok(addressees.every((session) => !/^(worker|reviewer)-|^ceo$/.test(session)));
  });

  test("a refused acknowledgement does not stop the message being queued, and is reported", async () => {
    const run = harness({ queue, send: async () => { throw new Error("telegram is down"); } });
    await assert.rejects(() => run.converse.forward(run.accept(chairmanUpdate(12))), /acknowledgement could not be sent/);
    assert.equal(run.queued().length, 1, "the message is queued whatever the acknowledgement did");
    assert.equal(converseLineOf(run.ledgerLines())?.error, "Error: telegram is down");
  });

  test("a button's order for the liaison: ONE entry, for the liaison and nobody else, with its provenance, and nothing sent to the chairman here", async () => {
    const run = ready({ roster: ROSTER });
    const result = await run.converse.orderLiaison({ text: "the chairman asked for more on a11ign/a11ign#2885:\n\n> row 2885 needs you", messageRef: "501" });
    assert.equal(result.queued, true);
    assert.equal(run.queued().length, 1);
    const [entry] = run.queued();
    assert.equal(entry.session, RECIPIENT);
    assert.equal(result.handoff, entry.id);
    for (const line of [SOURCE_LINE, "Telegram message: 501 (a button press)", "Received: 2026-10-02T10:00:", "the chairman asked for more on a11ign/a11ign#2885", CHAIRMAN_SENDER]) {
      assert.ok(entry.prompt.includes(line), `the entry carries ${JSON.stringify(line)}`);
    }
    assert.deepEqual(run.queued().map((queued) => queued.session).filter((session) => session !== RECIPIENT), [], "nobody else");
    assert.equal(run.provider.sent.length, 0, "telling the chairman is the caller's");
    assert.ok(buttonOrderText({ text: "t", messageRef: "7" }, START).endsWith("\nt"), "the words are last");
  });
}

/**
 * A chairman's message is queued once for the liaison, acknowledged in order, and never echoed.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 */
function forwardedOnce({ test, ready }: CaseKit): void {
  test("done-when 1, and the POSITIVE CONTROL: the chairman's message IS queued, once, for the liaison and nobody else, with its provenance, and acknowledged once in plain words", async () => {
    const run = ready();
    const result = await run.converse.forward(run.accept(chairmanUpdate(1)));
    assert.equal(result.outcome, "queued");
    assert.equal(run.queued().length, 1, "exactly one queue entry");
    const [entry] = run.queued();
    assert.equal(entry.session, "liaison");
    assert.equal(entry.session, RECIPIENT);
    for (const line of [SOURCE_LINE, "Telegram message: 101 (update 1)", "Received: 2026-10-02T10:00:", "why did the merge queue stall?", CHAIRMAN_SENDER]) {
      assert.ok(entry.prompt.includes(line), `the entry carries ${JSON.stringify(line)}`);
    }
    assert.equal(run.provider.sent.length, 1, "exactly one acknowledgement");
    assert.equal(run.provider.sent[0].text, "Got it, looking.");
    assert.equal(run.provider.sent[0].text, ACKNOWLEDGEMENT);
    assert.equal(run.provider.sent[0].replyTo, "101", "the acknowledgement answers the chairman's own message");
  });

  test("done-when 2, THE ORDER: the acknowledgement is sent BEFORE the order is delivered or queued (it fails if the ack is moved after it)", async () => {
    const run = ready();
    await run.converse.forward(run.accept(chairmanUpdate(20)));
    assert.deepEqual(run.events, ["send: Got it, looking.", "dispatch"]);
    assert.ok(run.events.indexOf("send: Got it, looking.") < run.events.indexOf("dispatch"));
  });

  test("done-when 4: the chairman's text reaches nobody's queue but the liaison's -- not ceo's, with ceo on the roster", async () => {
    const run = ready();
    await run.converse.forward(run.accept(chairmanUpdate(21, { text: "tell ceo the build is red" })));
    assert.deepEqual(run.queued().map((entry) => entry.session), ["liaison"]);
    assert.equal(run.queued().filter((entry) => entry.session === "ceo").length, 0);
    assert.ok(run.provider.sent.every((message) => !message.text.includes("build is red")), "the chat is not sent the words back either");
  });

  test("done-when 5: the ledger line carries `ackAt` and the handoff id, and no handoff id is in anything sent to the chat", async () => {
    const run = ready();
    await run.converse.forward(run.accept(chairmanUpdate(2)));
    const line = converseLineOf(run.ledgerLines());
    assert.ok(line, "a conversation line was written");
    assert.deepEqual([line.updateId, line.messageRef, line.verdict, line.ackRef], [2, "102", "queued", "fake-1"]);
    assert.equal(line.handoff, run.queued()[0].id);
    assert.match(String(line.ackAt), /^2026-10-02T10:00:\d\d\.\d{3}Z$/);
    assert.ok(Date.parse(String(line.ackAt)) >= START, "ackAt is a time one can subtract the inbound line's from");
    assert.ok(!JSON.stringify(run.ledgerLines()).includes("merge queue stall"), "the ledger does not hold the chairman's text");
    for (const message of run.provider.sent) assert.ok(!message.text.includes(line.handoff) && !/handoff/.test(message.text), "no handoff id reaches the chat");
  });

  test("two identical messages are two orders: the queue's id is a hash, so the ref and time in the text are what separate them", async () => {
    const run = ready();
    await run.converse.forward(run.accept(chairmanUpdate(3, { text: "ok" })));
    run.clock.at += 60_000;
    await run.converse.forward(run.accept(chairmanUpdate(4, { text: "ok" })));
    assert.equal(new Set(run.queued().map((entry) => entry.id)).size, 2);
    assert.equal(run.provider.sent.length, 2);
  });
}

describe("fake queue port", () => {

  const kit = kitFor(fakeQueue, "fake", false);

  forwardedOnce(kit);

  provenanceCases(kit);

  inboundAndPresses(kit);

});

describe("real queue (prompt-session.ts)", () => {

  const kit = kitFor(realQueue, "real", skipReason);

  forwardedOnce(kit);

  provenanceCases(kit);

  inboundAndPresses(kit);

});
