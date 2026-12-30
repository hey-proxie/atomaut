import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";

import { STANCE } from "../../prompt-session/stance-declaration.ts";
import { asWritten } from "../ledger/ledger.ts";
import type { NoticeMessage } from "./index.types.ts";
import { CHAIRMAN, core, createConverse, createFakeProvider, createInbound, createLedger, messageUpdate, mint, nextDirectory, NOTICE_MAX_TRIES, notReached, queueWillNotLoad, readLedgerLines, retryUndeliveredNotices, scratch, SOURCE, startNoticeRetries, tellingWhenUndelivered } from "./listen-fixture.test.support.ts";

describe("a queue that cannot load is told, not dropped (done-when 2)", () => {
  const refusal = new Error("the declaration cannot be read: set ATOMAUT_HOST");
  const unqueueable = async () => { throw refusal; };

  test("a message: the chairman is told in plain words (never the error's text), and the ledger line says refused and keeps the error", async () => {
    const { ledger, inbound } = core();
    const provider = createFakeProvider();
    const accepted = mint(inbound, messageUpdate(4, "are you there?"));
    const forward = tellingWhenUndelivered({ ledger, send: (message) => provider.send(message), converse: unqueueable });
    await assert.rejects(forward(accepted), /queue could not be reached/);
    assert.equal(provider.sent.length, 1);
    assert.equal(provider.sent[0].text, notReached());
    assert.ok(!/ATOMAUT_HOST|Error|declaration/.test(provider.sent[0].text), "no error text reaches the chairman (a11ign/a11ign#3538)");
    assert.equal(provider.sent[0].replyTo, String(accepted.messageId));
    const line = readLedgerLines(ledger.path).find((entry) => entry.origin === "converse");
    assert.ok(line, "no converse line was ledgered");
    assert.equal(line.verdict, "refused");
    assert.equal(asWritten(line).handoff, null);
    assert.match(String(line.error), /ATOMAUT_HOST/);
    assert.ok(!JSON.stringify(line).includes("are you there"), "the chairman's words are never in the ledger");
  });

  test("the REAL converse, whose roster read throws, leaves no line of its own, so the listener tells the chairman", async () => {
    const { ledger, inbound } = core();
    const provider = createFakeProvider();
    const send = (message: NoticeMessage) => provider.send(message);
    const queue = ({ promptOrQueue: () => 2, run: () => "", NOT_QUEUED_PREFIX: "NOT PROMPTED, AND NOT QUEUED: ", STANCE, EXIT: { OK: 0, REFUSED: 1, QUEUED: 2 }, attributed: (text: string) => text, handoffId: () => "h", readHandoffs: () => [] });
    const converse = createConverse({ chairman: CHAIRMAN, queuePath: join(scratch, "queue"), ledger, send, now: () => 1, agents: () => { throw refusal; }, queue });
    const telling = tellingWhenUndelivered({ ledger, send, converse: converse.forward });
    const accepted = mint(inbound, messageUpdate(7, "hello"));
    await assert.rejects(telling(accepted), /queue could not be reached/);
    assert.equal(provider.sent[0].text, "Got it, looking.", "the acknowledgement went first, before the queue threw");
    assert.equal(provider.sent[1].text, notReached());
    const converseLines = readLedgerLines(ledger.path).filter((entry) => entry.origin === "converse");
    assert.equal(converseLines.map((entry) => entry.verdict).join(','), "refused");
  });

  test("a failure converse DID ledger keeps its own line: the listener neither re-tells the chairman nor ledgers a second", async () => {
    const { ledger, inbound } = core();
    const provider = createFakeProvider();
    const accepted = mint(inbound, messageUpdate(8, "hello"));
    const accounted = async () => {
      ledger.append({ direction: "in", origin: "converse", updateId: accepted.updateId, verdict: "queued" });
      throw new Error("converse: the message was queued but the acknowledgement could not be sent");
    };
    await assert.rejects(tellingWhenUndelivered({ ledger, send: (message) => provider.send(message), converse: accounted })(accepted), /acknowledgement could not be sent/);
    assert.deepEqual(provider.sent, []);
    assert.equal(readLedgerLines(ledger.path).filter((entry) => entry.origin === "converse").length, 1);
  });

  test("when the chairman cannot be told either, that is the error, and the ledger line still says refused", async () => {
    const { ledger, inbound } = core();
    const accepted = mint(inbound, messageUpdate(6, "hello"));
    const forward = tellingWhenUndelivered({ ledger, send: async () => { throw new Error("telegram is down"); }, converse: unqueueable });
    await assert.rejects(forward(accepted), (error) => Error.isError(error) && /could not be told/.test(error.message) && /telegram is down/.test(String(error.cause)));
    assert.equal(readLedgerLines(ledger.path).find((entry) => entry.origin === "converse")?.verdict, "refused");
  });
});

const NOTICE_HOUR = 60 * 60_000;
const NOTICE_START = Date.parse("2026-12-05T10:00:00Z");

/** A ledger on a clock the test moves, holding the `refused` line `tellingWhenUndelivered` writes when the notice cannot be sent either (A11-502). */
async function refusedUnsent() {
  const directory = nextDirectory();
  let at = NOTICE_START;
  const ledger = createLedger({ path: join(scratch, `notice-${directory}.jsonl`), now: () => at });
  const inbound = createInbound({ ledger, chairman: CHAIRMAN });
  const accepted = mint(inbound, messageUpdate(40, "hello"));
  await assert.rejects(tellingWhenUndelivered({ ledger, send: async () => { throw new Error("telegram is down"); }, converse: queueWillNotLoad })(accepted), /could not be told/);
  return { ledger, accepted, advance: (ms: number) => { at += ms; }, now: () => at, notices: () => readLedgerLines(ledger.path).filter((line) => line.origin === "converse-notice") };
}

/** A send that fails `failures` times, then answers; `sent` holds what it was asked to send. */
function flakySend(failures: number) {
  const sent: NoticeMessage[] = [];
  let left = failures;
  const send = async (message: NoticeMessage) => {
    sent.push(message);
    if (left > 0) { left -= 1; throw new Error("telegram is down"); }
    return { messageRef: String(800 + sent.length) };
  };
  return { send, sent };
}

describe("A11-502: a notice that could not be sent is sent again", () => {
  test("A11-502: a notice that could not be sent is sent again on the next tick, and recorded once it is", async () => {
    const world = await refusedUnsent();
    const { send, sent } = flakySend(0);
    world.advance(60_000);
    await retryUndeliveredNotices({ ledger: world.ledger, send, now: world.now, log: () => {} });
    assert.deepEqual(sent, [{ text: notReached(), replyTo: String(world.accepted.messageId) }], "the notice, as a reply to the chairman's message");
    assert.deepEqual(world.notices().map(({ updateId, ackRef, attempt }) => ({ updateId, ackRef, attempt })), [{ updateId: world.accepted.updateId, ackRef: "801", attempt: 1 }]);
    world.advance(60_000);
    await retryUndeliveredNotices({ ledger: world.ledger, send, now: world.now, log: () => {} });
    assert.equal(sent.length, 1, "a notice that was sent is not sent again");
  });

  test("A11-502: a notice is tried at most three times, and a ledger line over a day old is not retried", async () => {
    const world = await refusedUnsent();
    const { send, sent } = flakySend(Infinity);
    const logged: string[] = [];
    for (let tick = 0; tick < NOTICE_MAX_TRIES + 2; tick += 1) {
      world.advance(60_000);
      await retryUndeliveredNotices({ ledger: world.ledger, send, now: world.now, log: (line) => { logged.push(line); } });
    }
    assert.equal(sent.length, NOTICE_MAX_TRIES, "three tries, then none");
    assert.deepEqual(world.notices().map((line) => line.attempt), [1, 2, 3]);
    assert.ok(world.notices().every((line) => asWritten(line).ackRef === null && /telegram is down/.test(String(line.error))));
    assert.deepEqual(logged, [`messaging:listen: the chairman's message ${world.accepted.updateId} was not delivered and could not be acknowledged after 3 tries`], "said once, after the third");

    const stale = await refusedUnsent();
    const late = flakySend(0);
    stale.advance(24 * NOTICE_HOUR + 60_000);
    await retryUndeliveredNotices({ ledger: stale.ledger, send: late.send, now: stale.now, log: () => {} });
    assert.deepEqual(late.sent, [], "a refusal over a day old is not replayed");
    stale.advance(-2 * 60_000);
    await retryUndeliveredNotices({ ledger: stale.ledger, send: late.send, now: stale.now, log: () => {} });
    assert.equal(late.sent.length, 1, "POSITIVE CONTROL: the same line inside the day is retried");
  });

  test("A11-502: a refused message whose notice was sent at the time is not sent again", async () => {
    const { ledger, inbound } = core();
    const told = createFakeProvider();
    const telling = tellingWhenUndelivered({ ledger, send: (message) => told.send(message), converse: queueWillNotLoad });
    const accepted = mint(inbound, messageUpdate(41, "hello"));
    await assert.rejects(telling(accepted), /queue could not be reached/);
    const { send, sent } = flakySend(0);
    await retryUndeliveredNotices({ ledger, send, now: () => 1_700_000_060_000, log: () => {} });
    assert.deepEqual(sent, []);
    assert.equal(told.sent.length, 1, "POSITIVE CONTROL: the notice was sent at the time");
  });

  test("A11-502: converse's own refused line, whose ackRef is its \"Got it\" and not the notice, is not sent a notice again", async () => {
    const world = await refusedUnsent();
    world.ledger.append({ direction: "in", origin: "converse", updateId: 77, messageRef: "977", verdict: "refused", delivery: null, refusals: ["full", "full"], ackRef: null, error: "telegram is down" });
    const { send, sent } = flakySend(0);
    await retryUndeliveredNotices({ ledger: world.ledger, send, now: world.now, log: () => {} });
    assert.deepEqual(sent.map((message) => message.replyTo), [String(world.accepted.messageId)], "only tellingWhenUndelivered's line is retried; converse.ts sends its own notice apart from its ackRef");
  });
});

describe("A11-502: the listener retries on a timer", () => {
  test("A11-502: the listener runs the retry at start and on its timer, and stops it when told to", async () => {
    const world = await refusedUnsent();
    const { send, sent } = flakySend(Infinity);
    const controller = new AbortController();
    const stop = startNoticeRetries({ ledger: world.ledger, send, now: world.now, log: () => {}, signal: controller.signal, every: 5 });
    for (let waited = 0; sent.length < NOTICE_MAX_TRIES && waited < 400; waited += 1) await new Promise((resolve) => { setTimeout(resolve, 5); });
    controller.abort();
    const atStop = sent.length;
    assert.equal(atStop, NOTICE_MAX_TRIES, "the first pass at start and the timer's after it, up to the bound");
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    assert.equal(sent.length, atStop);
    await stop();
    assert.match(SOURCE, /startNoticeRetries\(\{ ledger, send, now, log: err, signal: stopping \}\)/, "the listener starts the retry beside its poll");
    assert.match(SOURCE, /await stopRetries\(\);\n\s*lock\.release\(\);/, "the listener waits for a pass under way before it releases its lock");
  });

  test("A11-502: stopping waits for a pass already under way, so its line is written before the stop returns", async () => {
    const world = await refusedUnsent();
    const gate: PromiseWithResolvers<void> = Promise.withResolvers();
    const slow = async () => { await gate.promise; return { messageRef: "900" }; };
    const controller = new AbortController();
    const stop = startNoticeRetries({ ledger: world.ledger, send: slow, now: world.now, log: () => {}, signal: controller.signal, every: 60_000 });
    controller.abort();
    let isStopped = false;
    const stopping = (async () => {
      await stop();
      isStopped = true;
    })();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    assert.equal(isStopped, false, "the stop waits while the send is under way");
    gate.resolve();
    await stopping;
    assert.deepEqual(world.notices().map((line) => line.ackRef), ["900"], "the line is on the ledger when the stop returns");
  });
});
