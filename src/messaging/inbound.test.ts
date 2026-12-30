// @ts-check

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { acceptUpdate, actionData, BUTTON_ACTIONS, createInbound, DROP_REASON, isAccepted, optionData, parseButtonData } from "./inbound.ts";
import type { Accepted } from "./inbound.types.ts";
import { CHAIRMAN, CHANNEL_ID, GITHUB_TOKEN, GROUP_ID, harness, message, PASSWORD_LINE, press, PRIVATE_KEY_HEADER, scratchDirectory, STRANGER_ID, update } from "./inbound-fixture.ts";
import { asWritten, createLedger } from "./ledger/ledger.ts";
import type { LedgerLine } from "./ledger/ledger.types.ts";
import { parseChairmanOptions } from "./sources/requests/options-block.ts";

after(() => rmSync(scratchDirectory(), { recursive: true, force: true }));

function assertPressMalformed(updateId: number, fields: Record<string, unknown>) {
  const result = acceptUpdate(press(updateId, fields), { chairman: CHAIRMAN });
  assert.equal(result.ok, false, JSON.stringify(fields));
  assert.equal(!result.ok && result.reason, DROP_REASON.malformed, JSON.stringify(fields));
  const run = harness();
  assert.equal(run.handle(press(updateId, fields)).action, "ignore");
  assert.equal(run.lines()[0].verdict, "drop");
}

/** Asserts that `input`, the case called `name`, is refused for `expected`, and returns the reason given. */
function assertDroppedFor(name: string, input: unknown, expected: string) {
  const result = acceptUpdate(input, { chairman: CHAIRMAN });
  assert.equal(result.ok, false, `${name} was accepted`);
  assert.equal(!result.ok && result.reason, expected, name);
  return !result.ok && result.reason;
}

function assertIgnored(handled: ReturnType<ReturnType<typeof harness>["handle"]>, reason: string, why: string) {
  assert.equal(handled.action, "ignore", why);
  assert.equal(handled.action === "ignore" && handled.reason, reason, why);
}

function assertDroppedWithHash(line: LedgerLine) {
  assert.equal(line.verdict, "drop");
  assert.equal(line.reason, "unknown-callback-data");
  assert.match(line.sha256, /^[0-9a-f]{64}$/, "logged with a hash");
}

/** The five cases of the done-when, each the clean update with one thing changed. */
const FIVE = ([
  ["another user id", update(10, { from: { id: STRANGER_ID }, chat: { id: STRANGER_ID, type: "private" } }), DROP_REASON.wrongUser],
  ["the right user in a group", update(11, { chat: { id: GROUP_ID, type: "group" } }), DROP_REASON.notPrivateChat],
  ["an edited message", { update_id: 12, edited_message: message({ text: "edited" }) }, DROP_REASON.edited],
  ["a forward", update(13, { forward_origin: { type: "user", date: 1 } }), DROP_REASON.forwarded],
  ["a channel post", { update_id: 14, channel_post: message({ from: undefined, chat: { id: CHANNEL_ID, type: "channel" } }) }, DROP_REASON.channelPost],
]);

describe("identity (done-when 1)", () => {
  test("the chairman's private message IS accepted, forwarded and recorded: the positive control for every drop below", () => {
    const result = acceptUpdate(update(1), { chairman: CHAIRMAN });
    assert.ok(result.ok);
    assert.equal(isAccepted(result.ok && result.accepted, CHAIRMAN), false, "identity alone does not mint: only `handle` does, after the classifier");
    assert.deepEqual(
      result.ok && { kind: result.accepted.kind, text: result.accepted.text, userId: result.accepted.userId, chatId: result.accepted.chatId, messageId: result.accepted.messageId },
      { kind: "message", text: "why did the merge queue stall?", userId: CHAIRMAN.userId, chatId: CHAIRMAN.chatId, messageId: 7 },
    );
    const run = harness();
    const handled = run.handle(update(1));
    assert.equal(handled.action, "forward");
    assert.equal(handled.action === "forward" && handled.accepted.text, "why did the merge queue stall?");
    assert.ok(handled.action === "forward" && isAccepted(handled.accepted, CHAIRMAN), "what `handle` forwards is the minted value");
    assert.equal(run.lines().length, 1, "one ledger line per verdict");
    assert.equal(run.lines()[0].verdict, "forward");
  });

  test("a button press from the chairman is accepted too, and carries the data and the query id", () => {
    const result = acceptUpdate(press(2), { chairman: CHAIRMAN });
    assert.ok(result.ok);
    assert.equal(result.ok && result.accepted.kind, "button");
    assert.equal(result.ok && result.accepted.data, "ans:A");
    assert.equal(result.ok && result.accepted.callbackQueryId, "cbq-1");
    const handled = harness().handle(press(2));
    assert.equal(handled.action, "forward");
    assert.ok(handled.action === "forward" && isAccepted(handled.accepted, CHAIRMAN));
  });

  test("a button's data and query id must be strings: an object, a number, an empty string or a missing query id is malformed", () => {
    const bad = [{ data: { evil: 1 } }, { data: 7 }, { data: ["approve:1"] }, { data: null }, { data: "" }, { id: 5 }, { id: undefined }];
    for (const [index, fields] of bad.entries()) assertPressMalformed(40 + index, fields);
    assert.equal(acceptUpdate(press(50), { chairman: CHAIRMAN }).ok, true, "control: the clean press is accepted");
  });

  test("the five cases each DROP, and each with a reason of its own", () => {
    const reasons = new Set();
    for (const [name, input, expected] of FIVE) reasons.add(assertDroppedFor(name, input, expected));
    assert.equal(reasons.size, FIVE.length, "five distinct reasons");
  });
});

describe("identity (done-when 1)", () => {
  const DROPPED_THROUGH_HANDLE = FIVE.filter((row) => row[2] !== DROP_REASON.channelPost);

  test("through `handle`, each is ignored (nothing forwarded, nothing said to a stranger) and leaves one line with its reason", () => {
    const run = harness();
    for (const [name, input, expected] of DROPPED_THROUGH_HANDLE) {
      const handled = run.handle(input);
      assertIgnored(handled, expected, name);
    }
    assert.equal(DROPPED_THROUGH_HANDLE.length, FIVE.length - 1, "the control: only the channel post was set aside");
    assert.deepEqual(run.lines().map((line) => line.reason), DROPPED_THROUGH_HANDLE.map((row) => row[2]));
    assert.ok(run.lines().every((line) => line.verdict === "drop" && line.direction === "in"));
  });

  test("a drop in a group names the chat so the listener can leave it", () => {
    const handled = harness().handle(update(20, { chat: { id: GROUP_ID, type: "supergroup" } }));
    assert.deepEqual(handled.action === "ignore" && [handled.chatId, handled.chatType], [GROUP_ID, "supergroup"]);
  });

  test("a button press is held to the same identity: another user, a group, a forward-less stranger", () => {
    assert.equal(!acceptUpdate(press(30, { from: { id: STRANGER_ID } }), { chairman: CHAIRMAN }).ok, true);
    const inGroup = acceptUpdate(press(31, { message: message({ chat: { id: GROUP_ID, type: "group" } }) }), { chairman: CHAIRMAN });
    assert.equal(!inGroup.ok && inGroup.reason, DROP_REASON.notPrivateChat);
    const noMessage = acceptUpdate({ update_id: 32, callback_query: { id: "x", from: { id: CHAIRMAN.userId }, data: "approve:1" } }, { chairman: CHAIRMAN });
    assert.equal(noMessage.ok, false, "an inline-mode button has no chat to check, so it is not the chairman's private chat");
  });

  test("the rest of the update types, and the odd shapes, are dropped with a reason and never throw", () => {
    const cases = ([
      [{ update_id: 40, inline_query: { id: "q", from: { id: CHAIRMAN.userId }, query: "x" } }, DROP_REASON.unsupportedType],
      [{ update_id: 41, my_chat_member: {} }, DROP_REASON.unsupportedType],
      [{ update_id: 42, message: message(), edited_message: message() }, DROP_REASON.malformed],
      [{ update_id: 43 }, DROP_REASON.malformed],
      [{ update_id: 44, message: "text" }, DROP_REASON.malformed],
      [null, DROP_REASON.malformed],
      ["a string", DROP_REASON.malformed],
      [update(45, { from: undefined }), DROP_REASON.noSender],
      [update(46, { from: { id: "4242" } }), DROP_REASON.noSender],
      [update(47, { chat: { id: 77, type: "private" } }), DROP_REASON.wrongChat],
      [update(48, { text: undefined, photo: [{}] }), DROP_REASON.notText],
      [update(49, { text: "" }), DROP_REASON.notText],
    ]);
    for (const [input, expected] of cases) {
      const result = acceptUpdate(input, { chairman: CHAIRMAN });
      assert.equal(!result.ok && result.reason, expected, JSON.stringify(input)?.slice(0, 60));
    }
  });

  test("a chairman with an id missing refuses to run, rather than accepting an update that also has no id", () => {
    const sendersWithoutId = update(50, { from: {} });
    const unusedPath = join(scratchDirectory(), "unused.jsonl");
    for (const chairman of [{ userId: undefined, chatId: 1 }, { userId: 1, chatId: undefined }, {}, null, { userId: "4242", chatId: "4242" }]) {
      assert.throws(() => acceptUpdate(sendersWithoutId, { chairman: (chairman) }), TypeError);
      assert.throws(() => createInbound({ ledger: createLedger({ path: unusedPath, now: Date.now }), chairman: (chairman) }), TypeError);
    }
  });
});

/**
 * The value an update is minted into when it is forwarded; a refusal fails the test.
 * @param payload the update as the provider sends it
 */
const minted = (payload: unknown): Accepted => {
  const handled = harness().handle(payload);
  assert.equal(handled.action, "forward", `the update was not forwarded: ${JSON.stringify(handled)}`);
  return handled.action === "forward" ? handled.accepted : {};
};

describe("the reply target travels in the minted value (a11ign/a11ign#3062 done-whens 1 and 4)", () => {
  test("a reply to bot message 501 IS minted with replyToMessageId 501: the positive control, so a value that drops it fails here", () => {
    const accepted = minted(update(1, { reply_to_message: { message_id: 501 } }));
    assert.equal(accepted.replyToMessageId, 501);
    assert.ok(isAccepted(accepted, CHAIRMAN), "the field rides on the branded value, not on a copy of it");
  });

  test("everything that is not a reply to a message is null, never undefined and never what the sender wrote", () => {
    for (const [what, input] of ([
      ["a plain message", update(2)],
      ["a button press", press(3, { message: message({ reply_to_message: { message_id: 501 } }) })],
      ["a reply whose target is not an integer", update(4, { reply_to_message: { message_id: "501" } })],
      ["a reply whose target is a float", update(5, { reply_to_message: { message_id: 5.5 } })],
      ["a reply that is not an object", update(6, { reply_to_message: "501" })],
      ["a reply with no id", update(7, { reply_to_message: {} })],
    ])) {
      assert.equal(minted(input).replyToMessageId, null, what);
    }
  });

  test("the target is not in the ledger line: ids and a verdict only, as for every other field", () => {
    const run = harness();
    run.handle(update(8, { reply_to_message: { message_id: 501 } }));
    assert.ok(!run.raw().includes("replyToMessageId"), run.raw());
  });
});

describe("secrets and refusals (done-whens 2 and 3), through `handle`", () => {
  const SECRET_TEXT = `token ${GITHUB_TOKEN}\n${PRIVATE_KEY_HEADER}\n${PASSWORD_LINE}`;

  test("a message holding a token, a key header and a password is not forwarded, is deleted, and the verdict line holds no part of it", () => {
    const run = harness();
    const handled = run.handle(update(60, { text: SECRET_TEXT }));
    assert.equal(handled.action, "reply");
    assert.equal(handled.action === "reply" && handled.reason, "secret");
    assert.deepEqual(handled.action === "reply" && handled.deleteMessage, { chatId: CHAIRMAN.chatId, messageId: 7 });
    for (const fragment of [GITHUB_TOKEN, "PRIVATE KEY", "hunter2", "BEGIN", GITHUB_TOKEN.slice(4, 20)]) {
      assert.ok(!run.raw().includes(fragment), `the ledger holds ${fragment.slice(0, 6)}...`);
      assert.ok(!JSON.stringify(handled).includes(fragment), `the result holds ${fragment.slice(0, 6)}...`);
    }
    const [line] = run.lines();
    assert.equal(line.verdict, "drop");
    assert.equal(line.reason, "secret");
    assert.equal(line.length, SECRET_TEXT.length);
    assert.equal(asWritten(line).sha256, null, "no hash of a secret: a bare password would be a dictionary away");
  });

});

describe("secrets and refusals (done-whens 2 and 3), through `handle`", () => {
  test("#3442: the real miss and a withheld token are deleted, replied to by reason alone, and leave a line with no hash and no word of the value", () => {
    const FAKE = "zq-fake-value-0";
    const MIXED = "Aq9Zx7Lm2Kp4Vb8Nc3Jd5Hs6";
    const run = harness();
    const missed = run.handle(update(90, { text: `My password is: ${FAKE}`, message_id: 31 }));
    const withheld = run.handle(update(91, { text: MIXED, message_id: 32 }));
    assert.deepEqual([missed, withheld].map((each) => each.action === "reply" && each.reason), ["secret", "unsure"]);
    assert.deepEqual([missed, withheld].map((each) => each.action === "reply" && each.deleteMessage), [{ chatId: CHAIRMAN.chatId, messageId: 31 }, { chatId: CHAIRMAN.chatId, messageId: 32 }]);
    assert.match(withheld.action === "reply" ? withheld.text : "", /looks like a credential.*'not a secret'/);
    for (const fragment of [FAKE, "zq-fake", "fake-value", MIXED, MIXED.slice(0, 8), MIXED.slice(8, 16)]) {
      assert.ok(!run.raw().includes(fragment), `the ledger holds ${fragment}`);
      assert.ok(!JSON.stringify([missed, withheld]).includes(fragment), `a result holds ${fragment}`);
    }
    assert.deepEqual(run.lines().map((line) => [line.verdict, line.reason, asWritten(line).sha256]), [["drop", "secret", null], ["withhold", "unsure", null]]);
  });

  test("#3442: the withheld message resent with 'not a secret' is forwarded and recorded like any clean one: the positive control", () => {
    const run = harness();
    const handled = run.handle(update(92, { text: "Aq9Zx7Lm2Kp4Vb8Nc3Jd5Hs6 not a secret" }));
    assert.equal(handled.action, "forward");
    assert.deepEqual(run.lines().map((line) => [line.verdict, typeof line.sha256]), [["forward", "string"]]);
  });

  test("the three refusals of the done-when, and the question that is forwarded", () => {
    const run = harness();
    const texts = ["delete the atomaut repo", "force-push main", "buy the pro plan", "why did the merge queue stall?"];
    const handled = texts.map((text, index) => run.handle(update(70 + index, { text })));
    assert.deepEqual(handled.map((each) => each.action), ["reply", "reply", "reply", "forward"]);
    assert.deepEqual(handled.map((each) => each.action === "reply" ? each.reason : null), ["deletion", "deletion", "spending", null]);
    assert.ok(handled.slice(0, 3).every((each) => each.action === "reply" && each.deleteMessage === null && !each.text.includes("\n")), "one line, and a refusal is not deleted");
    assert.deepEqual(run.lines().map((line) => line.verdict), ["refuse", "refuse", "refuse", "forward"]);
  });

  test("a clean message's line holds a length and a sha256 of the text, and never the text", () => {
    const run = harness();
    const text = "why did the merge queue stall?";
    run.handle(update(80, { text }));
    const [line] = run.lines();
    assert.equal(line.length, text.length);
    assert.equal(line.sha256, createHash("sha256").update(text).digest("hex"));
    assert.ok(!run.raw().includes("merge queue"), "no part of the text");
    assert.deepEqual(Object.keys(asWritten(line)).toSorted(compareCodeUnits), ["chatId", "chatType", "direction", "kind", "length", "reason", "sha256", "ts", "updateId", "userId", "verdict"]);
  });

  test("a stranger's text is recorded as length and hash only", () => {
    const run = harness();
    run.handle(update(81, { from: { id: STRANGER_ID }, chat: { id: STRANGER_ID, type: "private" }, text: "attacker-chosen words" }));
    assert.ok(!run.raw().includes("attacker"));
    assert.equal(run.lines()[0].length, "attacker-chosen words".length);
    assert.equal(run.lines()[0].userId, STRANGER_ID);
  });

  test("an id that is not an integer is not recorded: it would be attacker text in a field that looks like a number", () => {
    const run = harness();
    run.handle(update(82, { from: { id: "<script>" }, chat: { id: "x".repeat(50), type: "private" } }));
    assert.ok(!run.raw().includes("script") && !run.raw().includes("xxxx"));
    assert.equal(asWritten(run.lines()[0]).userId, null);
  });
});

describe("a replayed update id is acted on once (done-when 4)", () => {
  test("the same batch handed over twice forwards once and writes one line per update", () => {
    const run = harness();
    const batch = [update(90), update(91, { text: "delete the repo" }), update(92, { chat: { id: GROUP_ID, type: "group" } })];
    const first = batch.map((each) => run.handle(each).action);
    const again = batch.map((each) => run.handle(each).action);
    assert.deepEqual(first, ["forward", "reply", "ignore"]);
    assert.deepEqual(again, ["replayed", "replayed", "replayed"]);
    assert.equal(run.lines().length, 3, "a replay writes no line: 100 replays must not write 100");
  });

  test("it holds across a restart, because the ledger is the memory", () => {
    const run = harness();
    assert.equal(run.handle(update(100)).action, "forward");
    run.restart();
    assert.deepEqual(run.handle(update(100)), { action: "replayed", updateId: 100 });
    assert.equal(run.handle(update(101)).action, "forward", "a NEW id still goes through after the restart");
    assert.equal(run.lines().length, 2);
  });

  test("a different update id with the same text is a new update, and the same id with different text is a replay (dedupe is by id)", () => {
    const run = harness();
    assert.equal(run.handle(update(110)).action, "forward");
    assert.equal(run.handle(update(111)).action, "forward");
    assert.equal(run.handle(update(110, { text: "something else entirely" })).action, "replayed");
  });

  test("an update with no usable id cannot be deduplicated, so each is judged and recorded", () => {
    const run = harness();
    assert.equal(run.handle({ message: message() }).action, "ignore");
    assert.equal(run.handle({ message: message() }).action, "ignore");
    assert.equal(run.lines().length, 2);
  });

  test("if the ledger cannot be written the update is NOT forwarded", () => {
    const failing = { read: () => [], append: () => { throw new Error("disk full"); } };
    const inbound = createInbound({ ledger: failing, chairman: CHAIRMAN });
    assert.throws(() => inbound.handle(update(120)), /disk full/);
  });
});

describe("a button's callback_data is a closed vocabulary", () => {
  test("the control: an option id and each of the six fixed words are forwarded, and each parses to what it names", () => {
    const run = harness();
    const forwarded = [optionData("A"), ...BUTTON_ACTIONS.map((name) => actionData(name))];
    assert.deepEqual(BUTTON_ACTIONS, ["approve", "done", "stuck", "later", "explain", "forme"], "the set is the chairman's point 5, and this pins it");
    for (const [index, data] of forwarded.entries()) {
      assert.equal(run.handle(press(300 + index, { data })).action, "forward", data);
    }
    assert.deepEqual(parseButtonData("ans:A"), { kind: "option", id: "A" });
    assert.deepEqual(parseButtonData("act:later"), { kind: "action", name: "later" });
  });

  test("anything else is dropped with its own reason and a hash of the data, and is never forwarded", () => {
    const unknown = ["approve:2885", "ans:", "ans:A B", `ans:${"A".repeat(17)}`, "ANS:A", "act:", "act:rm", "act:Approve", "later", "ans:A\n", "ans: A", "ans:<!--", "x"];
    const run = harness();
    for (const [index, data] of unknown.entries()) {
      const handled = run.handle(press(400 + index, { data }));
      assertIgnored(handled, DROP_REASON.unknownCallbackData, JSON.stringify(data));
    }
    const lines = run.lines();
    assert.equal(lines.length, unknown.length, "one ledger line per press");
    for (const line of lines) assertDroppedWithHash(line);
    assert.ok(!run.raw().includes("approve:2885") && !run.raw().includes("act:rm"), "and never with the data itself");
  });

  test("the option-id shape is the one a brief's options block accepts: they cannot drift, because this module cannot import it", () => {
    const ids = ["A", "B", "a-1", "x_y", "0", "A".repeat(16), "A".repeat(17), "", "a b", "a;b", "é", "a.b"];
    for (const id of ids) {
      const isParsedByBrief = parseChairmanOptions(`<!-- chairman-options: ${id}=label -->`).options.length === 1;
      assert.equal(parseButtonData(optionData(id)) !== null, isParsedByBrief, JSON.stringify(id));
    }
  });
});
