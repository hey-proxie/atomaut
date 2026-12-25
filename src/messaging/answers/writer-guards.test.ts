import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { join } from "node:path";
import { answerComment, buttonData, STEPS } from "../answers.ts";
import { createInbound } from "../inbound.ts";
import { createLedger, foldLedger } from "../ledger/ledger.ts";
import { acceptedOf, ANSWER_LABEL, answersFromJs, CHAIRMAN, KEY, fixtureGithub, harness, press, scratch, stepsDone } from "./answers-fixture.test.support.ts";

describe("the writer refuses what the inbound did not mint (done-when 5)", () => {
  test("a plain object, a copy of a minted value, a JSON round trip, and a value minted for other ids are all refused, and nothing is read or written", async () => {
    const rig = harness();
    const minted = rig.minted(press(1));
    const other = createInbound({ ledger: createLedger({ path: join(scratch, "other.jsonl"), now: Date.now }), chairman: { userId: 1, chatId: 1 } });
    const foreign = (other.handle({ update_id: 1, callback_query: { id: "c", from: { id: 1 }, data: buttonData("A"), message: { message_id: 501, chat: { id: 1, type: "private" } } } }));
    assert.equal(foreign.action, "forward");
    const unbranded = [
      { kind: "button", data: buttonData("A"), messageId: 501, chatId: CHAIRMAN.chatId, callbackQueryId: "x" },
      { ...minted },
      // eslint-disable-next-line unicorn/prefer-structured-clone -- the JSON round trip is the case under test: a copy that keeps what JSON drops would not be the same value
      JSON.parse(JSON.stringify(minted)),
      acceptedOf(foreign),
      null,
      "ans:A",
    ];
    for (const value of unbranded) {
      assert.throws(() => rig.answers().answer(value), TypeError, JSON.stringify(value));
    }
    assert.deepEqual(rig.github.calls, []);
    const answered = await rig.answers().answer(minted);
    assert.equal(answered.reason, "answered");
  });

  test("a writer built without both of the chairman's ids is refused at construction", () => {
    const github = fixtureGithub();
    for (const chairman of [{ userId: 1 }, { chatId: 1 }, null, { userId: "1", chatId: 1 }]) {
      assert.throws(() => answersFromJs.create({ ledger: createLedger({ path: join(scratch, "x.jsonl"), now: Date.now }), github, chairman: (chairman), answerLabel: ANSWER_LABEL, now: Date.now }), TypeError);
    }
  });

  test("a writer built without a label to set is refused at construction, so it cannot answer without waking ceo", () => {
    const github = fixtureGithub();
    for (const answerLabel of [undefined, "", null, 7]) {
      assert.throws(() => answersFromJs.create({ ledger: createLedger({ path: join(scratch, "x.jsonl"), now: Date.now }), github, chairman: CHAIRMAN, answerLabel: (answerLabel), now: Date.now }), TypeError);
    }
  });
});

describe("what the ledger keeps", () => {
  test("answer lines do not disturb the core's fold: no `key`, so the request's notification state is unchanged", async () => {
    const rig = harness();
    const before = foldLedger(rig.lines()).get(KEY);
    await rig.hear(press(1));
    assert.deepEqual(foldLedger(rig.lines()).get(KEY), before);
    assert.deepEqual(stepsDone(rig.lines()), [...STEPS]);
  });

  test("the provenance line is the one the design names", () => {
    assert.equal(answerComment({ ref: "9", at: "2026-10-02T10:00:00.000Z", option: { id: "B", label: "hold" }, text: null }),
      "Chairman answered via Telegram, verified id, message 9, 2026-10-02T10:00:00.000Z: B (hold)");
  });
});
