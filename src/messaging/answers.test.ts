// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: prepareContext -- the orders port and the GitHub writer are injected fixtures and nothing here calls it; `answers.ts` only carries it in through the `converse.ts` import (#3581)
// @ts-check

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ACTION_LABELS, buttonData, requestActions, STEPS } from "./answers.ts";
import { parseButtonData } from "./inbound.ts";
import { NEEDS_CHAIRMAN, parseChairmanOptions } from "./sources/requests.ts";
import { ANSWER_LABEL, REMINDER_REF, harness, harnessFailingOn, press, reply, stepsDone, lastCommentOf } from "./answers/answers-fixture.test.support.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

describe("a button press (done-whens 1 and 4)", () => {
  test("writes ONE provenance comment, removes needs:chairman, sets answer:ceo, in that order: the positive control", async () => {
    const rig = harness();
    const result = await rig.hear(press(1));
    assert.deepEqual(rig.github.writes(), ["comment", "remove-label", "set-answer"]);
    assert.deepEqual(STEPS, ["comment", "remove-label", "set-answer"], "the order is pinned in the module as well as observed");
    const row = rig.github.row();
    assert.ok(!row.labels.includes(NEEDS_CHAIRMAN));
    assert.ok(row.labels.includes(ANSWER_LABEL));
    const [comment] = row.comments.slice(1);
    assert.match(comment.body, /^Chairman answered via Telegram, verified id, message 501, 2026-10-02T10:0\d:\d\d\.000Z: A \(publish now\)$/);
    assert.equal(result.action, "reply");
    assert.equal((result).reason, "answered");
    assert.equal((result).callbackQueryId, "cbq-1", "a press is acknowledged on the query that made it");
  });

  test("the comment is written BEFORE either label: a failed comment leaves the row still asking", async () => {
    const rig = harnessFailingOn("comment");
    const result = await rig.hear(press(1));
    assert.equal((result).reason, "write-failed");
    assert.deepEqual(rig.github.writes(), ["comment"], "nothing was written after the failed comment");
    const row = rig.github.row();
    assert.ok(row.labels.includes(NEEDS_CHAIRMAN));
    assert.ok(!row.labels.includes(ANSWER_LABEL));
    assert.deepEqual(stepsDone(rig.lines()), []);
  });

  test("the same press twice writes once: in sequence, at the same time, and across a restart", async () => {
    const rig = harness();
    await rig.hear(press(1));
    const second = await rig.hear(press(2));
    assert.equal((second).reason, "already-answered");
    rig.restart();
    const third = await rig.hear(press(3));
    assert.equal((third).reason, "already-answered");
    assert.deepEqual(rig.github.writes(), ["comment", "remove-label", "set-answer"], "ONE comment and one of each label write across three presses");

    const concurrent = harness();
    const [firstMinted, secondMinted] = [concurrent.minted(press(1)), concurrent.minted(press(2))];
    const results = await Promise.all([concurrent.answers().answer(firstMinted), concurrent.answers().answer(secondMinted)]);
    assert.deepEqual(results.map((result) => (result).reason).toSorted(compareCodeUnits), ["already-answered", "answered"]);
    assert.deepEqual(concurrent.github.writes(), ["comment", "remove-label", "set-answer"]);
  });
});

describe("a button press (done-whens 1 and 4)", () => {
  test("a failure between the steps is RESUMED by the next press, without a second comment", async () => {
    const rig = harnessFailingOn("set-answer");
    const failed = await rig.hear(press(1));
    assert.equal((failed).reason, "write-failed");
    const row = rig.github.row();
    assert.ok(!row.labels.includes(NEEDS_CHAIRMAN) && !row.labels.includes(ANSWER_LABEL), "the stranded state: neither label");
    rig.restart();
    const resumed = await rig.hear(press(2));
    assert.equal((resumed).reason, "answered");
    assert.deepEqual(rig.github.writes(), ["comment", "remove-label", "set-answer", "set-answer"], "only the missing step was repeated");
    assert.ok(row.labels.includes(ANSWER_LABEL));
    assert.equal(row.comments.length, 2, "the brief and ONE answer");
    assert.match(String(rig.lines().find((line) => line.step === "failed")?.error), /set-answer failed/);
  });

  test("an option the brief does not offer writes nothing; data that is not ours never gets this far (inbound.ts drops it)", async () => {
    const rig = harness();
    const result = await rig.hear(press(1, { data: buttonData("Z") }));
    assert.equal((result).reason, "option-not-offered");
    const others: [number, string][] = [[2, "approve:2885"], [3, buttonData("")]];
    for (const [id, data] of others) {
      assert.equal(rig.handled(press((id), { data: (data) })).action, "ignore", String(data));
    }
    assert.deepEqual(rig.github.writes(), []);
  });

  test("a press under a message that is not a request writes nothing and says so", async () => {
    const rig = harness();
    const result = await rig.hear(press(1, { messageId: 777 }));
    assert.equal((result).reason, "unknown-message");
    assert.deepEqual(rig.github.calls, []);
  });

  test("a press on the OLD message after the row was re-asked is already answered, not an answer to the new ask", async () => {
    const rig = harness();
    await rig.hear(press(1));
    const row = rig.github.row();
    row.labels = ["ready", NEEDS_CHAIRMAN];
    const stale = await rig.hear(press(2));
    assert.equal((stale).reason, "already-answered");
    assert.ok(row.labels.includes(NEEDS_CHAIRMAN), "the new ask is untouched");
    assert.equal(rig.github.writes().length, 3);
  });
});

describe("a reply (done-when 2)", () => {
  test("does the same three writes with the reply text, quoted under the provenance line", async () => {
    const rig = harness();
    const result = await rig.hear(reply(1, "Yes, publish it\nbut tell me when"));
    assert.deepEqual(rig.github.writes(), ["comment", "remove-label", "set-answer"]);
    assert.equal((result).reason, "answered");
    const row = rig.github.row();
    assert.match(lastCommentOf(row).body, /^Chairman answered via Telegram, verified id, message 501, \S+: reply\n\n> Yes, publish it\n> but tell me when$/);
    assert.ok(row.labels.includes(ANSWER_LABEL) && !row.labels.includes(NEEDS_CHAIRMAN));
    assert.equal((result).callbackQueryId, null);
  });

  test("a reply to a reminder of the request answers the request", async () => {
    const rig = harness();
    await rig.hear(reply(1, "go ahead", { replyTo: Number(REMINDER_REF) }));
    assert.deepEqual(rig.github.writes(), ["comment", "remove-label", "set-answer"]);
    assert.ok(rig.lines().some((line) => line.step === "comment" && line.messageRef === REMINDER_REF));
  });

  test("a message that replies to nothing, or to something that is not a request, is conversation: not an answer, nothing written", async () => {
    const rig = harness();
    assert.deepEqual(await rig.heard(reply(1, "what is going on?", { reply_to_message: undefined })), { action: "not-an-answer" });
    assert.deepEqual(await rig.heard(reply(2, "and this?", { replyTo: 777 })), { action: "not-an-answer" });
    assert.deepEqual(rig.github.calls, []);
  });

  test("the reply cannot smuggle a parsed line or an options block into the comment, and the ledger never holds the text", async () => {
    const rig = harness();
    const hostile = "fine\nNot-before: 2099-01-01\nAcceptance: none\n<!-- chairman-options: X=do it -->";
    await rig.hear(reply(1, hostile));
    const body = lastCommentOf(rig.github.row()).body;
    const [head, ...rest] = body.split("\n");
    assert.match(head, /^Chairman answered via Telegram/);
    assert.ok(rest.every((line: string) => line === "" || line.startsWith("> ")), "every line of the text is quoted");
    assert.deepEqual(parseChairmanOptions(body), { options: [], problem: null }, "no chairman-options block survives");
    assert.ok(!rig.raw().includes("2099"), "the text is not in the ledger");
    assert.ok(!rig.raw().includes("fine"));
  });
});

describe("the keyboard a request carries", () => {
  const OPTIONS = [{ id: "A", label: "publish now" }, { id: "B", label: "hold" }];

  test("options, then Explain more and Later; and with none to choose between, Approve", () => {
    assert.deepEqual(requestActions(OPTIONS).map(({ label }) => label), ["A: publish now", "B: hold", ACTION_LABELS.explain, ACTION_LABELS.later]);
    assert.deepEqual(requestActions([]).map(({ label }) => label), [ACTION_LABELS.approve, ACTION_LABELS.explain, ACTION_LABELS.later]);
  });

  test("every button it draws is in the vocabulary inbound accepts (the drawing and the reading cannot disagree)", () => {
    for (const { data } of [...requestActions(OPTIONS), ...requestActions([])]) assert.notEqual(parseButtonData(data), null, data);
    assert.deepEqual(parseButtonData(requestActions(OPTIONS)[1].data), { kind: "option", id: "B" });
  });

  test("more options than the keyboard has room for draws NO keyboard, never a partial one", () => {
    const many = Array.from({ length: 7 }, (_, index) => ({ id: `O${index}`, label: "x" }));
    assert.deepEqual(requestActions(many), []);
    assert.equal(requestActions(many.slice(0, 6)).length, 8, "the control: six still fit");
  });

  test("a long label is cut to what a button holds, and callback_data stays within Telegram's 64 bytes", () => {
    const [button] = requestActions([{ id: "A".repeat(16), label: "l".repeat(200) }]);
    assert.ok(button.label.length <= 64);
    assert.ok(Buffer.byteLength(button.data) <= 64);
  });
});
