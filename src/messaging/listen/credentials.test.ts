import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import type { Answered } from "../answers.types.ts";
import type { NoticeMessage } from "./index.types.ts";
import { CHAIRMAN, core, createConverse, createFakeProvider, createForwarder, messageUpdate, recordingQueue } from "./listen-fixture.test.support.ts";

const FAKE_VALUE = "zq-fake-value-0";
const MIXED = "Aq9Zx7Lm2Kp4Vb8Nc3Jd5Hs6";
const GITHUB = ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
/** Each of these holds a credential of the row's classes 1 to 3, and each needs the real classifier to refuse it. */
const CREDENTIAL_MESSAGES = [
  `My password is: ${FAKE_VALUE}`, `password is ${FAKE_VALUE}`, `password: ${FAKE_VALUE}`, `password = ${FAKE_VALUE}`, `pw: ${FAKE_VALUE}`, `pwd=${FAKE_VALUE}`, `here's my password ${FAKE_VALUE}`, `my password ${FAKE_VALUE}`,
  `${FAKE_VALUE} is my password`, GITHUB, ["xox", "b-1234567890-abcdefghijkl"].join(""), ["AK", "IA", "ABCDEFGHIJKLMNOP"].join(""), MIXED, `look: ${MIXED} thanks`,
];
/** What of the value must appear nowhere afterwards: the whole, and a piece too long to be a coincidence. */
const FRAGMENTS = [FAKE_VALUE, "zq-fake", "fake-value", GITHUB.slice(0, 20), MIXED, MIXED.slice(4, 14), "abcdefghijkl", "ABCDEFGHIJKLMNOP"];

/**
 * The running loop over real `createInbound`, the real forwarder and the real `converse`, with a recorder at every port that leaves the process.
 * @param texts the messages the chairman sends, in order
 */
async function run(texts: string[]) {
  const { ledger, inbound, path } = core();
  const queue = recordingQueue();
  const toAnswers: Record<string, unknown>[] = ([]);
  const provider = createFakeProvider();
  for (const [index, text] of texts.entries()) provider.receive(messageUpdate(300 + index, text));
  const send = (message: NoticeMessage) => provider.send(message);
  const conversation = createConverse({ chairman: CHAIRMAN, ledger, send, queue: queue.port, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }] });
  const answers = { answer: async (accepted: Record<string, unknown>): Promise<Answered> => { toAnswers.push(accepted); return { action: "not-an-answer" }; } };
  const offsets = { path: "/nowhere/offset", read: () => undefined, write: () => {} };
  await provider.listen({ inbound, offsets, chairman: CHAIRMAN, sleep: async () => {}, onForward: createForwarder({ answers, send, converse: async (accepted) => { await conversation.forward(accepted); }, log: () => {} }) });
  return { queue: queue.calls, toAnswers, wire: { sent: provider.sent, deleted: provider.deleted }, ledgerText: readFileSync(path, "utf8") };
}

describe("#3442: a credential reaches neither the queue, the answers path, the ledger nor a quote, read end to end over recording ports", () => {
  test("POSITIVE CONTROL: a benign message IS queued once and answered once, so the empty readings below are not an inert harness", async () => {
    const result = await run(["why did the merge queue stall?"]);
    assert.equal(result.queue.length, 1, "the queue port was called once for the clean message");
    assert.equal(result.toAnswers.length, 1);
    assert.equal(result.wire.deleted.length, 0);
    assert.equal(result.wire.sent.length, 1, "converse's acknowledgement");
  });

  test("every credential message: the queue port is never called, `answers` never sees it, the one reply carries no replyTo, and nothing is written with any part of it", async () => {
    assert.equal(CREDENTIAL_MESSAGES.length, 14, "the population is not empty");
    for (const text of CREDENTIAL_MESSAGES) assertCredentialDropped(text, await run([text]));
  });

  test("a withheld message is told once and the same message resent with 'not a secret' is queued", async () => {
    const withheld = await run([MIXED]);
    assert.match(withheld.wire.sent[0].text, /looks like a credential/);
    const released = await run([`${MIXED} not a secret`]);
    assert.equal(released.queue.length, 1);
    assert.equal(released.wire.deleted.length, 0);
  });

  test("a credential and a benign message in one batch: only the benign one is queued", async () => {
    const result = await run([`password: ${FAKE_VALUE}`, "how is the queue today?"]);
    assert.equal(result.queue.length, 1);
    assert.equal(result.toAnswers.length, 1);
    assert.ok(!JSON.stringify(result.queue).includes(FAKE_VALUE));
  });
});

type CredentialRun = Awaited<ReturnType<typeof run>>;

function assertCredentialDropped(text: string, result: CredentialRun) {
  const label = text.replace(FAKE_VALUE, "<X>").slice(0, 30);
  assert.deepEqual(result.queue, [], `the queue was called for ${label}`);
  assert.deepEqual(result.toAnswers, [], `answers read ${label}`);
  assert.equal(result.wire.deleted.length, 1, `${label} was not deleted from the chat`);
  assert.equal(result.wire.sent.length, 1, `${label}: exactly one reply`);
  assert.equal(Object.hasOwn(result.wire.sent[0], "replyTo") && result.wire.sent[0].replyTo !== undefined, false, `the reply to ${label} quotes the message`);
  assertNoFragmentIn(result, label);
  const lines = result.ledgerText.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 1, "one line: the verdict, and nothing from converse");
  assert.ok(["drop", "withhold"].includes(lines[0].verdict) && lines[0].sha256 === null, `${label}: ${lines[0].verdict}, hash ${lines[0].sha256}`);
}

function assertNoFragmentIn(result: CredentialRun, label: string) {
  for (const fragment of FRAGMENTS) {
    assert.ok(!result.ledgerText.includes(fragment), `the ledger holds ${fragment} after ${label}`);
    assert.ok(!JSON.stringify(result.wire).includes(fragment), `the chat was sent ${fragment} after ${label}`);
  }
}
