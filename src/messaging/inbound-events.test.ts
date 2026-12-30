// @ts-check

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { createInbound, isAccepted } from "./inbound.ts";
import { optionData } from "./inbound/button-data.ts";
import { DROP_REASON } from "./inbound/drop-reason.ts";
import type { VoiceIdentity } from "./inbound-events.types.ts";
import { CHAIRMAN, freshLedgerPath, PASSWORD_LINE, scratchDirectory, update } from "./inbound-fixture.ts";
import { asWritten, createLedger, readLedgerLines } from "./ledger/ledger.ts";

const ROOM_IDENTITY: VoiceIdentity = { from: "room" };
const event = (id: number, over: Record<string, unknown> = {}) => ({ id, from: "room", kind: "message" as const, text: "what is ready", ...over });
function voice(identity: VoiceIdentity | undefined = ROOM_IDENTITY) {
  const path = freshLedgerPath("events");
  const inbound = () => createInbound({ ledger: createLedger({ path, now: Date.now }), chairman: CHAIRMAN, identity });
  return { inbound, accept: inbound().accept, lines: () => readLedgerLines(path) };
}

after(() => rmSync(scratchDirectory(), { recursive: true, force: true }));

describe("HEY-68: an inbound event is checked against the provider's declared identity", () => {

  test("the declared identity's message is forwarded, minted for the chairman, and carries who it is from", () => {
    const run = voice();
    const action = run.accept(event(1));
    assert.ok(action.action === "forward", JSON.stringify(action));
    assert.equal(isAccepted(action.accepted, CHAIRMAN), true);
    assert.deepEqual({ ...action.accepted }, { kind: "message", updateId: 1, userId: 4242, chatId: 4242, replyToMessageId: null, from: "room", messageId: 1, text: "what is ready" });
    const [line] = run.lines();
    assert.deepEqual([line.verdict, asWritten(line).userId, asWritten(line).chatId, line.from, line.length], ["forward", null, null, "room", 13]);
    assert.doesNotMatch(JSON.stringify(line), /what is ready/);
  });

  test("an id already taken in is not acted on again, also after a restart", () => {
    const run = voice();
    run.accept(event(2));
    assert.deepEqual(run.accept(event(2)), { action: "replayed", updateId: 2 });
    assert.deepEqual(run.inbound().accept(event(2)), { action: "replayed", updateId: 2 });
    assert.equal(run.lines().length, 1);
  });

  test("another identity, no declared identity and a malformed event are each dropped with their own reason", () => {
    const reasonOf = (run: ReturnType<typeof voice>, input: unknown) => {
      const action = run.accept(input);
      assert.ok(action.action === "ignore", JSON.stringify(action));
      return action.reason;
    };
    assert.equal(reasonOf(voice(), event(3, { from: "hallway" })), DROP_REASON.wrongIdentity);
    assert.equal(reasonOf(voice({ from: "" }), event(3, { from: "" })), DROP_REASON.noIdentity);
    const undeclaredPath = join(scratchDirectory(), "undeclared.jsonl");
    const undeclared = createInbound({ ledger: createLedger({ path: undeclaredPath, now: Date.now }), chairman: CHAIRMAN });
    const dropped = undeclared.accept(event(3));
    assert.equal(dropped.action === "ignore" && dropped.reason, DROP_REASON.noIdentity);
    for (const bad of [null, event(1.5), event(4, { text: "" }), event(4, { text: 7 }), event(4, { kind: "shout" }), event(4, { from: 7 }), { id: 4, from: "room", kind: "button" }]) {
      assert.equal(reasonOf(voice(), bad), DROP_REASON.malformed, JSON.stringify(bad));
    }
  });

  test("the classifier and the button vocabulary hold an event as they hold an update, with no chat message to delete", () => {
    const run = voice();
    const secret = run.accept(event(5, { text: PASSWORD_LINE }));
    assert.ok(secret.action === "reply", JSON.stringify(secret));
    assert.equal(secret.deleteMessage, null);
    assert.equal(asWritten(run.lines()[0]).sha256, null);
    const unknown = run.accept({ id: 6, from: "room", kind: "button", data: "rm:all" });
    assert.equal(unknown.action === "ignore" && unknown.reason, DROP_REASON.unknownCallbackData);
    const pressed = run.accept({ id: 7, from: "room", kind: "button", data: optionData("A") });
    assert.ok(pressed.action === "forward", JSON.stringify(pressed));
    assert.equal(pressed.accepted.messageId, null, "so it can point at no message the organisation sent, whatever the provider's ids are");
  });
});

describe("HEY-68: event ids and Telegram's update ids are two memories", () => {
  test("a ledger line with `from: null`, from a provider that declared no identity, is an event's; one with no `from` is an update's", () => {
    const path = join(scratchDirectory(), "old-lines.jsonl");
    writeFileSync(path, `${JSON.stringify({ direction: "in", updateId: 50, from: null })}\n${JSON.stringify({ direction: "in", updateId: 51 })}\n`);
    const restarted = createInbound({ ledger: createLedger({ path, now: Date.now }), chairman: CHAIRMAN, identity: { from: "room" } });
    assert.equal(restarted.accept({ id: 50, from: "room", kind: "message", text: "hello" }).action, "replayed");
    assert.equal(restarted.accept({ id: 51, from: "room", kind: "message", text: "hello" }).action, "forward");
    assert.equal(restarted.handle(update(51)).action, "replayed");
    assert.equal(restarted.handle(update(50)).action, "forward");
  });

  test("the line of an event no identity was declared for says `from: null`, and an update's line says nothing", () => {
    const path = join(scratchDirectory(), "written-lines.jsonl");
    const inbound = createInbound({ ledger: createLedger({ path, now: Date.now }), chairman: CHAIRMAN });
    inbound.accept({ id: 60, from: "room", kind: "message", text: "hello" });
    inbound.handle(update(61));
    const [event, updated] = readLedgerLines(path);
    assert.deepEqual([asWritten(event).from, "from" in asWritten(updated), "event" in asWritten(event)], [null, false, false]);
  });


  test("neither is taken for a replay of the other, before or after a restart", () => {
    const path = join(scratchDirectory(), "two-memories.jsonl");
    const inbound = () => createInbound({ ledger: createLedger({ path, now: Date.now }), chairman: CHAIRMAN, identity: { from: "room" } });
    const first = inbound();
    assert.equal(first.handle(update(41)).action, "forward");
    assert.equal(first.accept({ id: 41, from: "room", kind: "message", text: "hello" }).action, "forward");
    assert.equal(first.accept({ id: 42, from: "room", kind: "message", text: "hello" }).action, "forward");
    assert.equal(first.handle(update(42)).action, "forward");
    const restarted = inbound();
    assert.equal(restarted.handle(update(41)).action, "replayed");
    assert.equal(restarted.accept({ id: 42, from: "room", kind: "message", text: "hello" }).action, "replayed");
  });
});
