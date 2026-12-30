import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { actionData } from "../inbound/button-data.ts";
import { STATUS } from "../ledger/ledger.ts";
import { NEEDS_CHAIRMAN } from "../sources/requests.ts";
import { ASK_REF, harness, KEY, openRow, press, REPO, stepsDone } from "./answers-fixture.test.support.ts";
import { SNOOZE_MS, snoozedUntil } from "./snooze.ts";

describe("approve and done are answers in their own words (done-when 4's counterpart: they RESOLVE)", () => {
  for (const [name, label] of [["approve", "Approve"], ["done", "Done"]]) {
    test(`${name} writes the three steps with the comment naming it, and takes the keyboard off`, async () => {
      const rig = harness({ initial: openRow({ comments: [{ body: "**Brief for the chairman**\nShall we?", createdAt: "2026-10-02T09:00:00Z", authorAssociation: "OWNER" }] }) });
      const result = (await rig.hear(press(1, { data: actionData(name) })));
      assert.deepEqual(rig.github.writes(), ["comment", "remove-label", "set-answer"]);
      assert.match(rig.github.row().comments[1].body, new RegExp(String.raw`: ${name} \(${label}\)$`));
      assert.equal(result.reason, "answered");
      assert.equal(result.clearKeyboard, ASK_REF);
    });
  }
});

describe("later snoozes for 24 hours and is not an answer (done-when 4)", () => {
  test("it writes one snooze line, touches no label and no comment, and leaves the keyboard", async () => {
    const rig = harness();
    const result = (await rig.hear(press(1, { data: actionData("later") })));
    assert.equal(result.reason, "snoozed");
    assert.equal(result.clearKeyboard, null, "the request still needs an answer, so its buttons stay");
    assert.deepEqual(rig.github.writes(), [], "no label and no comment");
    const row = rig.github.row();
    assert.ok(row.labels.includes(NEEDS_CHAIRMAN), "the label stays");
    const [line, ...others] = rig.lines().filter((entry) => entry.step === "snooze");
    assert.equal(others.length, 0);
    assert.equal(line.request, KEY);
    const until = String(line.until);
    assert.ok(Math.abs(Date.parse(until) - Date.parse(line.ts) - SNOOZE_MS) <= 5000, "24 hours from the press");
    assert.equal(stepsDone(rig.lines()).length, 0, "and it is not one of the answer's steps");
    assert.equal(snoozedUntil(rig.lines(), KEY, Date.parse(line.ts) + 1000), Date.parse(until));
    assert.equal(snoozedUntil(rig.lines(), KEY, Date.parse(until) + 1), null, "and it ends");
  });

  test("a second press while snoozed writes nothing more", async () => {
    const rig = harness();
    await rig.hear(press(1, { data: actionData("later") }));
    const again = (await rig.hear(press(2, { data: actionData("later") })));
    assert.equal(again.reason, "already-snoozed");
    assert.equal(rig.lines().filter((entry) => entry.step === "snooze").length, 1);
  });

  test("an answer, or a cleared notice, ends the snooze: a re-ask is a new ask (and the control: without either it holds)", async () => {
    const rig = harness();
    await rig.hear(press(1, { data: actionData("later") }));
    const at = Date.now();
    const lastLine = rig.lines().at(-1);
    const lastAt = String(lastLine?.ts);
    assert.ok(snoozedUntil(rig.lines(), KEY, Date.parse(lastAt)) !== null, "control: the snooze holds");
    const answered = [...rig.lines(), { ts: "", direction: "answer", request: KEY, step: "set-answer", messageRef: ASK_REF }];
    assert.equal(snoozedUntil(answered, KEY, at), null);
    const cleared = [...rig.lines(), { ts: "", key: KEY, kind: "cleared", status: STATUS.sent }];
    assert.equal(snoozedUntil(cleared, KEY, at), null);
    assert.equal(snoozedUntil(rig.lines(), `request:${REPO}#1`, at), null, "another request's snooze is not this one's");
  });
});
