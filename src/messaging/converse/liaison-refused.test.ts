import assert from "node:assert/strict";
import { describe } from "node:test";
import { ACKNOWLEDGEMENT, CHAIRMAN_SENDER, FALLBACK_RECIPIENT, notReached, PASSED_REFUSED, PASSED_SEAT_ABSENT, RECIPIENT, SOURCE_LINE } from "../converse.ts";
import { converseLineOf, DEEP, fakeQueue, fillQueue, harness, kitFor, chairmanUpdate, plain, realQueue, ROSTER, skipReason, WITHOUT_LIAISON } from "./converse-fixture.test.support.ts";
import type { PromptOrder, CaseKit } from "./converse-fixture.test.support.types.ts";

/**
 * What the chairman is told after a reroute, a double refusal, or the liaison taking it.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 */
function reportedToChairman({ test, ready }: CaseKit): void {
  test("done-when 2: what he is told after \"Got it\" for a rerouted message holds none of the queue's words, a handoff, a path, an error class or a session he does not know", async () => {
    for (const setup of [() => ready({ roster: WITHOUT_LIAISON }), () => { const run = ready(); fillQueue(run.queuePath, DEEP); return run; }]) await assertToldPlainly(setup());
    assert.equal(PASSED_SEAT_ABSENT, "The liaison isn't running; I've passed this to ceo.");
    assert.throws(() => plain("NOT PROMPTED, AND NOT QUEUED: no session named \"liaison\""), "the matcher notices the old refusal text (it can fail)");
    assert.throws(() => plain("sent to worker-7"), "and a session he does not know");
  });

  test("done-when 2: ceo's queue refusing too is the one case a message is lost: he is told so in plain words and asked to send it again, and the ledger says refused", async () => {
    const absent = ready({ roster: ROSTER.filter((agent) => agent.label !== RECIPIENT && agent.label !== FALLBACK_RECIPIENT) });
    const full = ready();
    fillQueue(full.queuePath, DEEP);
    fillQueue(full.queuePath, DEEP, FALLBACK_RECIPIENT);
    for (const run of [absent, full]) await assertMessageLost(run);
  });

  test("done-when 2, the POSITIVE CONTROL: the liaison present -- one message, one acknowledgement and no extra message, nothing for ceo", async () => {
    const run = ready();
    const result = await run.converse.forward(run.accept(chairmanUpdate(5)));
    assert.equal(result.outcome, "queued");
    assert.deepEqual(run.queued().map((entry) => entry.session), [RECIPIENT]);
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT]);
    const line = converseLineOf(run.ledgerLines());
    assert.ok(line, "the ledger holds the converse line");
    assert.deepEqual([line.verdict, line.taker, line.refusals], ["queued", RECIPIENT, []]);
    assert.ok(!run.queued()[0].prompt.includes("came to you"), "no reroute line when the liaison took it");
  });
}

async function assertToldPlainly(run: ReturnType<typeof harness>) {
  await run.converse.forward(run.accept(chairmanUpdate(5)));
  assert.equal(run.provider.sent.length, 2);
  plain(run.provider.sent[1].text);
}

async function assertMessageLost(run: ReturnType<typeof harness>) {
  const before = run.queued().length;
  const result = await run.converse.forward(run.accept(chairmanUpdate(5)));
  assert.equal(result.outcome, "refused");
  assert.equal(run.queued().length, before, "nothing was queued for anybody");
  assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, notReached()]);
  plain(run.provider.sent[1].text);
  assert.match(run.provider.sent[1].text, /nothing was delivered\. Please send it again\.$/);
  const line = converseLineOf(run.ledgerLines());
  assert.ok(line, "the ledger holds the converse line");
  assert.deepEqual([line.verdict, line.taker, line.handoff, line.refusals.length], ["refused", null, null, 2], "both refusals are kept in the ledger");
}

/**
 * The liaison's queue refuses (seat absent, inbox full, or a queue that says QUEUED and holds nothing): the message goes to ceo, with the reason.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 * @param kit.queue the queue port the cases drive
 */
function liaisonRefused({ test, ready, queue }: CaseKit): void {
  test("done-when 1: the liaison seat ABSENT from the roster -- the message is queued for ceo, with its provenance and a line saying why, and the ledger says so", async () => {
    const run = ready({ roster: WITHOUT_LIAISON });
    const result = await run.converse.forward(run.accept(chairmanUpdate(5)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.notEqual(result.outcome, "refused");
    const [entry] = run.queued();
    assert.equal(run.queued().length, 1, "one entry, read back from the queue file");
    assert.equal(entry.session, FALLBACK_RECIPIENT);
    for (const line of [SOURCE_LINE, "This is the chairman speaking, not a session.", "Telegram message: 105 (update 5)", CHAIRMAN_SENDER, "why did the merge queue stall?",
      `It came to you, ${FALLBACK_RECIPIENT}, and not to the ${RECIPIENT}, because the ${RECIPIENT}'s queue refused it: NOT PROMPTED, AND NOT QUEUED:`]) {
      assert.ok(entry.prompt.includes(line), `ceo's entry carries ${JSON.stringify(line)}`);
    }
    assert.ok(entry.prompt.endsWith("\nwhy did the merge queue stall?"), "the chairman's words are still last");
    const line = converseLineOf(run.ledgerLines());
    assert.ok(line, "the ledger holds the converse line");
    assert.equal(line.verdict, "rerouted-to-ceo");
    assert.equal(line.taker, FALLBACK_RECIPIENT);
    assert.equal(line.handoff, entry.id, "the ledger carries ceo's handoff id");
    assert.equal(run.ledgerLines().filter((candidate) => candidate.origin === "converse").length, 1, "one line per message");
    assert.match(line.refusals[0], /^NOT PROMPTED, AND NOT QUEUED: /, "the queue's refusal is kept in the ledger, first line");
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, PASSED_SEAT_ABSENT]);
  });

  test("done-when 1: the liaison's inbox FULL -- the message is queued for ceo, the liaison's queue is no deeper, and the ledger says so", async () => {
    const run = ready();
    fillQueue(run.queuePath, DEEP);
    const result = await run.converse.forward(run.accept(chairmanUpdate(6)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.equal(run.queued().filter((entry) => entry.session === RECIPIENT).length, DEEP, "the refused message did not join the queue it was refused for joining");
    const entry = run.queued().find((candidate) => candidate.session === FALLBACK_RECIPIENT);
    assert.ok(entry, "the fallback recipient was queued");
    assert.ok(entry.prompt.includes("why did the merge queue stall?") && entry.prompt.includes(SOURCE_LINE));
    assert.ok(entry.prompt.includes(`because the ${RECIPIENT}'s queue refused it: NOT PROMPTED, AND NOT QUEUED: "liaison" already has ${DEEP} order(s) waiting`), "the line names the reason");
    assert.ok(entry.prompt.split("why did the merge queue stall?").length === 2, "the refusal text, which repeats the message, is cut to its first line: the words appear once");
    const line = converseLineOf(run.ledgerLines());
    assert.ok(line, "the ledger holds the converse line");
    assert.deepEqual([line.verdict, line.taker, line.handoff], ["rerouted-to-ceo", FALLBACK_RECIPIENT, entry.id]);
    assert.ok(!JSON.stringify(line).includes("why did the merge queue stall?"), "the ledger holds refs and a verdict, never the chairman's words");
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, PASSED_REFUSED]);
  });

  test("done-when 1: a liaison queue that says QUEUED and holds nothing (or cannot be written) is a refusal too, and goes to ceo", async () => {
    const forgetful = { ...queue, promptOrQueue: (order: PromptOrder) => (order.label === RECIPIENT ? queue.EXIT.QUEUED : queue.promptOrQueue(order)) };
    const run = harness({ queue: forgetful });
    const result = await run.converse.forward(run.accept(chairmanUpdate(7)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.deepEqual(run.queued().map((entry) => entry.session), [FALLBACK_RECIPIENT]);
    const line = converseLineOf(run.ledgerLines());
    assert.ok(line, "the ledger holds the converse line");
    assert.match(line.refusals[0], /not in the queue file/);
  });
}

describe("fake queue port", () => {

  const kit = kitFor(fakeQueue, "fake", false);

  liaisonRefused(kit);

  reportedToChairman(kit);

});

describe("real queue (prompt-session.ts)", () => {

  const kit = kitFor(realQueue, "real", skipReason);

  liaisonRefused(kit);

  reportedToChairman(kit);

});
