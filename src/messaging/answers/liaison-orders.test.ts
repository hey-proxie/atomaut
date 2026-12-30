import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { actionData } from "../inbound/button-data.ts";
import { FORME_STEP, verifyApproval } from "../session-queue/approval.ts";
import { NEEDS_CHAIRMAN } from "../sources/requests.ts";
import { ASK_REF, fixtureOrders, harness, openRow, press, REMINDER_REF } from "./answers-fixture.test.support.ts";
import type { FixtureOrder } from "./answers-fixture.types.ts";

/** What the chairman must never read: the queue's vocabulary, a handoff, a path, an error class. */
const INTERNAL = /NOT PROMPTED|NOT QUEUED|queue|handoff|\.mjs|[/\\]|Error/i;

describe("explain and stuck queue ONE order for the liaison and nobody else (done-when 5)", () => {
  for (const [name, lead] of [["explain", "the chairman asked for more on a11ign/a11ign#2885"], ["stuck", "the chairman is stuck at a11ign/a11ign#2885"]]) {
    test(`${name}: one order, naming the ask as it was sent, and no write to the row`, async () => {
      const orders = fixtureOrders();
      const rig = harness({ initial: openRow(), orders });
      const result = (await rig.hear(press(1, { data: actionData(name) })));
      assert.equal(result.reason, "asked");
      assert.equal(orders.calls.length, 1);
      assert.ok(orders.calls[0].text.startsWith(lead), orders.calls[0].text);
      assert.ok(orders.calls[0].text.includes("> row 2885 needs you"), "the ask, quoted, as the ledger holds it");
      assert.deepEqual(rig.github.writes(), []);
      assert.equal(result.clearKeyboard, null);
      assert.equal(rig.lines().filter((entry) => entry.step === name && entry.handoff === "h1").length, 1);
    });
  }

  test("the same press again sends nothing more; a refused order is recorded and the next press retries", async () => {
    const orders = fixtureOrders();
    const rig = harness({ initial: openRow(), orders });
    await rig.hear(press(1, { data: actionData("explain") }));
    const again = (await rig.hear(press(2, { data: actionData("explain") })));
    assert.equal(again.reason, "already-asked");
    assert.equal(orders.calls.length, 1);

    const refusing = fixtureOrders({ queued: false, say: "not delivered: NOT PROMPTED, AND NOT QUEUED: no session named liaison", handoff: null, taker: null, told: null });
    const refusingRig = harness({ initial: openRow(), orders: refusing });
    const refused = (await refusingRig.hear(press(1, { data: actionData("stuck") })));
    assert.equal(refused.reason, "order-refused");
    assert.equal(refused.text, "I couldn't pass that to the liaison or to ceo, so nothing was sent. Press again to retry.");
    assert.ok(!INTERNAL.test(refused.text), "the chairman reads none of the queue's words");
    const failed = refusingRig.lines().find((entry) => entry.step === "failed");
    assert.equal(failed?.failedStep, "stuck");
    assert.match(String(failed?.error), /NOT PROMPTED, AND NOT QUEUED/, "the queue's words are kept in the ledger");
    refusing.outcome = { queued: true, say: "ok", handoff: "h2", taker: null, told: null };
    Object.assign(refusing, { liaison: async (order: FixtureOrder) => { refusing.calls.push(order); return { queued: true, say: "ok", handoff: "h2" }; } });
    const retried = await refusingRig.hear(press(2, { data: actionData("stuck") }));
    assert.equal(retried.reason, "asked");
  });

  test("a port that throws is a refusal the chairman is told, not a crash; with no port at all nothing is sent", async () => {
    const throwing = { liaison: async () => { throw new Error("the queue could not load"); } };
    const rig = harness({ initial: openRow(), orders: throwing });
    const thrown = (await rig.hear(press(1, { data: actionData("explain") })));
    assert.equal(thrown.reason, "order-refused");
    assert.ok(!INTERNAL.test(thrown.text) && !/could not load|Error/.test(thrown.text), "no describeError text reaches the chairman");
    assert.match(String(rig.lines().find((entry) => entry.step === "failed")?.error), /the queue could not load/, "it is in the ledger");
    const none = (await harness().hear(press(1, { data: actionData("explain") })));
    assert.equal(none.reason, "no-liaison");
  });

  test("done-when 3 (#3538): an order the liaison's queue refused and ceo's took is told in plain words, recorded once with its taker, and a second press sends nothing", async () => {
    const told = "The liaison isn't running; I've passed this to ceo.";
    const orders = fixtureOrders({ queued: true, say: "queued for ceo, handoff h9", handoff: "h9", taker: "ceo", told });
    const rig = harness({ initial: openRow(), orders });
    const result = (await rig.hear(press(1, { data: actionData("explain") })));
    assert.equal(result.reason, "asked-fallback");
    assert.equal(result.text, told);
    assert.ok(!INTERNAL.test(result.text));
    assert.deepEqual(rig.lines().filter((entry) => entry.step === "explain").map((entry) => [entry.handoff, entry.taker]), [["h9", "ceo"]]);
    const repeat = await rig.hear(press(2, { data: actionData("explain") }));
    assert.equal(repeat.reason, "already-asked");
    assert.equal(orders.calls.length, 1);
  });
});

describe("explain and stuck queue ONE order for the liaison and nobody else (done-when 5)", () => {
  test("forme (#3581): a press writes ONE line chairman:queue accepts as his OK, leaves the row asking, and tells him in plain words", async () => {
    const orders = fixtureOrders();
    const rig = harness({ initial: openRow(), orders });
    const before = rig.lines().length;
    const result = (await rig.hear(press(1, { data: actionData("forme") })));
    assert.equal(result.reason, "queued-for-session");
    assert.equal(result.text, "I've asked your session to do this. Nothing happens until it reads the queue.");
    assert.ok(!/chairman:queue|\.mjs|#\d|\bq-/.test(result.text), "it names the queue as a place, and says nothing of what it holds");
    assert.equal(result.clearKeyboard, null, "the request is still asking, so its keyboard stays");
    const written = rig.lines().slice(before).filter((entry) => entry.direction === "answer");
    assert.deepEqual(written.map(({ direction, step, via, messageRef }) => ({ direction, step, via, messageRef })),
      [{ direction: "answer", step: FORME_STEP, via: "button", messageRef: ASK_REF }]);
    assert.equal("key" in written[0], false, "no `key`, so the delivery fold never mistakes it for a notification");
    assert.deepEqual(rig.github.writes(), [], "a press is not an answer: no comment, and the label is untouched");
    assert.deepEqual(rig.github.row().labels, ["ready", NEEDS_CHAIRMAN]);
    assert.equal(orders.calls.length, 0, "the ask is the liaison's `chairman:queue add`, not this press");
  });

  test("forme (#3581): the two files agree on the shape: verifyApproval accepts the ref the press wrote, and only that ref", async () => {
    const rig = harness();
    assert.equal(verifyApproval(rig.lines(), { ref: ASK_REF, words: "" }).ok, false, "before the press there is no OK");
    await rig.hear(press(1, { data: actionData("forme") }));
    assert.deepEqual(verifyApproval(rig.lines(), { ref: ASK_REF, words: "" }), { ok: true });
    assert.equal(verifyApproval(rig.lines(), { ref: REMINDER_REF, words: "" }).ok, false, "a press is the OK for the message it sat under, not for its sibling");
  });

  test("forme (#3581): the same press twice writes one line and says so, across a restart too", async () => {
    const rig = harness();
    const first = (await rig.hear(press(1, { data: actionData("forme") })));
    const again = (await rig.hear(press(2, { data: actionData("forme") })));
    rig.restart();
    const afterRestart = (await rig.hear(press(3, { data: actionData("forme") })));
    assert.deepEqual([first.reason, again.reason, afterRestart.reason], ["queued-for-session", "already-queued", "already-queued"]);
    assert.match(again.text, /already asked/);
    assert.equal(rig.lines().filter((entry) => entry.step === FORME_STEP).length, 1);
    assert.deepEqual(rig.github.writes(), []);
  });

  test("forme (#3581): each message is its own OK, and the request's other presses are unaffected (snooze still works after)", async () => {
    const rig = harness();
    await rig.hear(press(1, { data: actionData("forme") }));
    const onReminder = (await rig.hear(press(2, { messageId: Number(REMINDER_REF), data: actionData("forme") })));
    assert.equal(onReminder.reason, "queued-for-session");
    assert.deepEqual(rig.lines().filter((entry) => entry.step === FORME_STEP).map((entry) => entry.messageRef), [ASK_REF, REMINDER_REF]);
    const laterReply = await rig.hear(press(3, { data: actionData("later") }));
    assert.equal(laterReply.reason, "snoozed");
    const answerReply = await rig.hear(press(4));
    assert.equal(answerReply.reason, "answered", "the request can still be answered: the forme line is not one of the answer's steps");
  });

  test("forme (#3581) POSITIVE CONTROL: a press on an unknown message, or on a request no longer asking, writes nothing, and verifyApproval refuses its ref", async () => {
    const rig = harness();
    const before = rig.raw();
    const unknown = (await rig.hear(press(1, { messageId: 777, data: actionData("forme") })));
    assert.equal(unknown.reason, "unknown-message");
    assert.equal(rig.lines().some((entry) => entry.step === FORME_STEP), false);
    assert.equal(verifyApproval(rig.lines(), { ref: "777", words: "" }).ok, false);
    assert.equal(rig.raw().replace(before, "").includes('"step":"forme"'), false);
    const formeAgain = await rig.hear(press(2, { data: actionData("forme") }));
    assert.equal(formeAgain.reason, "queued-for-session");
    const gone = harness({ initial: openRow({ labels: ["ready"] }) });
    const goneReply = await gone.hear(press(1, { data: actionData("forme") }));
    assert.equal(goneReply.reason, "no-longer-asking");
    assert.equal(gone.lines().some((entry) => entry.step === FORME_STEP), false);
  });
});
