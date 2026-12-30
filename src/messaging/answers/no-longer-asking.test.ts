import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { buttonData } from "../answers.ts";
import { actionData } from "../inbound/button-data.ts";
import { ASK_REF, assertAlreadyAnswered, fixtureOrders, harness, harnessFailingOn, openRow, press, REMINDER_REF, reply, REPO, ROW } from "./answers-fixture.test.support.ts";
import type { RowChange } from "./no-longer-asking.types.ts";

describe("a row that no longer asks (done-when 3)", () => {
  const cases: [string, RowChange][] = [
    ["its label is gone", { labels: ["ready"] }],
    ["it was closed with the label gone", { state: "CLOSED", labels: ["done"] }],
  ];
  for (const [name, more] of cases) {
    test(`${name}: nothing is written and the reply states the row as it is NOW`, async () => {
      const rig = harness({ initial: openRow(more) });
      const result = await rig.hear(press(1));
      assert.equal(result.reason, "no-longer-asking");
      assert.deepEqual(rig.github.writes(), []);
      assert.match(result.text, new RegExp(String.raw`${REPO}#${ROW} is not asking you anything now \(${String(more.state ?? "OPEN").toLowerCase()};`));
      for (const label of more.labels) assert.ok(result.text.includes(label), "the labels it has now are named");
      assert.equal(result.callbackQueryId, "cbq-1");
    });
  }

  test("the state is READ for every answer, never remembered: the same press reports what the row is at that moment", async () => {
    const rig = harness({ initial: openRow({ labels: ["ready"] }) });
    const openReply = await rig.hear(press(1));
    assert.match(openReply.text, /open; ready\)/);
    rig.github.row().state = "CLOSED";
    const closedReply = await rig.hear(press(2));
    assert.match(closedReply.text, /closed; ready\)/);
    assert.equal(rig.github.calls.filter((call) => call.op === "readRow").length, 2);
  });

  test("a reply to a request whose label is gone is answered with its state too, and writes nothing", async () => {
    const rig = harness({ initial: openRow({ labels: ["ready"] }) });
    const result = await rig.hear(reply(1, "yes"));
    assert.equal(result.reason, "no-longer-asking");
    assert.deepEqual(rig.github.writes(), []);
  });
});

describe("a press on a message that can no longer be answered is told so, and its keyboard comes off (done-when 6)", () => {
  test("already answered, whichever button it is, and after the label is gone on ANOTHER message of the request", async () => {
    const orders = fixtureOrders();
    const rig = harness({ initial: openRow(), orders });
    await rig.hear(press(1));
    const again: [number, string][] = [[2, buttonData("A")], [3, actionData("later")], [4, actionData("explain")]];
    for (const [id, data] of again) await assertAlreadyAnswered(rig, id, data);
    const onReminder = await rig.hear(press(5, { messageId: Number(REMINDER_REF), data: actionData("later") }));
    assert.equal(onReminder.reason, "no-longer-asking");
    assert.equal(onReminder.clearKeyboard, REMINDER_REF);
    assert.equal(orders.calls.length, 0, "no order went for a request that was answered");
    assert.equal(rig.github.writes().length, 3, "one answer's three writes, and no more");
  });

  test("a typed reply that answers takes the keyboard off the message it replied to; a failed write does not", async () => {
    const rig = harness();
    const typed = await rig.hear(reply(1, "yes, publish"));
    assert.equal(typed.reason, "answered");
    assert.equal(typed.clearKeyboard, ASK_REF);
    const failingRig = harnessFailingOn("remove-label");
    const failed = await failingRig.hear(press(1));
    assert.equal(failed.reason, "write-failed");
    assert.equal(failed.clearKeyboard, null, "the press must be possible again to resume the answer");
  });
});
