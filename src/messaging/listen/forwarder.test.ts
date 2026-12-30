import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Answered } from "../answers.types.ts";
import type { AnswerStub } from "../listen.types.ts";
import { CHAIRMAN, clearKeyboardOf, core, createFakeProvider, createForwarder, messageUpdate, mint, pressUpdate, REQUEST_MESSAGE } from "./listen-fixture.test.support.ts";

/**
 * @param consumers the recorders the forwarder routes to
 * @param provider the fake provider the forwarder's replies go to
 */
const forwarderOver = (consumers: ReturnType<typeof recorders>, provider: ReturnType<typeof createFakeProvider>) => createForwarder({
  answers: consumers.answers, converse: consumers.converse, send: (message) => provider.send(message), log: () => {},
});

/**
 * Recorders for the two consumers. `answers` takes a press and a reply to REQUEST_MESSAGE, as the real one does, and calls the rest not an answer.
 * The `answers` recorder is a deliberately partial `Answered`, with only the fields the forwarder reads.
 */
function recorders() {
  const toConverse: Record<string, unknown>[] = [];
  const toAnswers: Record<string, unknown>[] = [];
  const answers = {
    answer: async (accepted: Record<string, unknown>): Promise<Answered> => {
      toAnswers.push(accepted);
      const isTakes = accepted.kind === "button" || accepted.replyToMessageId === REQUEST_MESSAGE;
      return isTakes ? { action: "reply", reason: "answered", request: null, text: "Recorded on a11ign/a11ign#2885: ceo has it.", chatId: CHAIRMAN.chatId, callbackQueryId: null, clearKeyboard: null } : { action: "not-an-answer" };
    },
  };
  const converse = async (accepted: Record<string, unknown>) => { toConverse.push(accepted); };
  return { toConverse, toAnswers, answers, converse };
}

describe("routing (done-when 1)", () => {
  test("a message that is not an answer reaches converse with the minted value", async () => {
    const { inbound } = core();
    const consumers = recorders();
    const provider = createFakeProvider();
    const accepted = mint(inbound, messageUpdate(1, "how is the queue today?"));
    await forwarderOver(consumers, provider)(accepted);
    assert.deepEqual(consumers.toConverse, [accepted], "converse did not get the very value the core minted");
    assert.deepEqual(provider.sent, [], "converse speaks for itself; the listener says nothing");
  });

  test("a button press reaches answers with the minted value, converse is not called, and what answers says is sent to the chairman", async () => {
    const { inbound } = core();
    const consumers = recorders();
    const provider = createFakeProvider();
    const accepted = mint(inbound, pressUpdate(2));
    await forwarderOver(consumers, provider)(accepted);
    assert.deepEqual(consumers.toAnswers, [accepted]);
    assert.deepEqual(consumers.toConverse, []);
    assert.deepEqual(provider.sent.map((message) => message.text), ["Recorded on a11ign/a11ign#2885: ceo has it."]);
  });

  test("a reply to a request reaches answers and NEVER converse (routing by kind alone would send it to conversation)", async () => {
    const { inbound } = core();
    const consumers = recorders();
    const provider = createFakeProvider();
    const accepted = mint(inbound, messageUpdate(3, "hold it until Monday", REQUEST_MESSAGE));
    await forwarderOver(consumers, provider)(accepted);
    assert.deepEqual(consumers.toAnswers, [accepted]);
    assert.deepEqual(consumers.toConverse, [], "an answer the chairman gave was also queued for ceo as conversation");
    assert.equal(provider.sent.length, 1);
  });
});

/** An answers port whose every answer is the same reply, with the keyboard `clear` names taken off. */
const replying = (clear: string | null): AnswerStub => ({ answer: async () => ({ action: "reply", reason: "already-answered", request: null, text: "That was already answered.", chatId: CHAIRMAN.chatId, callbackQueryId: null, clearKeyboard: clear }) });

describe("a message that can no longer be answered has its keyboard taken off (a11ign/a11ign#3423 done-when 6)", () => {
  test("the keyboard comes off BEFORE the reply goes, and the control: with nothing to clear no call is made", async () => {
    const { inbound } = core();
    const order: unknown[] = [];
    const forward = createForwarder({
      answers: replying(String(REQUEST_MESSAGE)), converse: async () => {}, log: () => {},
      send: async ({ text }) => { order.push(`send ${text}`); return {}; }, clearKeyboard: async (ref) => { order.push(`clear ${ref}`); },
    });
    await forward(mint(inbound, pressUpdate(60)));
    assert.deepEqual(order, [`clear ${REQUEST_MESSAGE}`, "send That was already answered."]);

    const quiet: unknown[] = [];
    const none = createForwarder({ answers: replying(null), converse: async () => {}, log: () => {}, send: async () => ({}), clearKeyboard: async (ref) => { quiet.push(ref); } });
    await none(mint(inbound, pressUpdate(61)));
    assert.deepEqual(quiet, []);
  });

  test("a keyboard that cannot be taken off is logged, and the reply still goes", async () => {
    const { inbound } = core();
    const logged: string[] = ([]);
    const sent: unknown[] = [];
    const forward = createForwarder({
      answers: replying("501"), converse: async () => {}, log: (line) => { logged.push(line); },
      send: async ({ text }) => { sent.push(text); return {}; }, clearKeyboard: async () => { throw new Error("message to edit not found"); },
    });
    await forward(mint(inbound, pressUpdate(62)));
    assert.deepEqual(sent, ["That was already answered."]);
    assert.match(logged.join("\n"), /could not take the keyboard off message 501: message to edit not found/);
  });

  test("the program takes a keyboard off through the provider's own clearKeyboard (messaging contract 1.1), and a provider without one has no keyboard to clear", async () => {
    const cleared: string[] = [];
    await clearKeyboardOf({ clearKeyboard: async (ref: string) => { cleared.push(ref); } })("501");
    assert.deepEqual(cleared, ["501"], "the positive control: the provider that offers it was asked");
    await assert.doesNotReject(() => clearKeyboardOf({})("501"));
    await assert.rejects(() => clearKeyboardOf({ clearKeyboard: async () => { throw new Error("message to edit not found"); } })("501"), /message to edit not found/, "its failure reaches the forwarder, which logs it and still replies");
  });
});
