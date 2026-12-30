import assert from "node:assert/strict";
import { describe } from "node:test";

import { present } from "../../lib/present.ts";
import { ACKNOWLEDGEMENT, CHAIRMAN_SENDER, FALLBACK_RECIPIENT, notReached, PASSED_REFUSED, PASSED_SEAT_ABSENT, RECIPIENT } from "../converse.ts";
import { asWritten } from "../ledger/ledger.ts";
import { converseLineOf, harness, kitFor } from "./converse-fixture.test.support.ts";
import type { CaseKit } from "./converse-fixture.test.support.types.ts";
import { CEO_FREE, chairmanUpdate, ROSTER, WITHOUT_LIAISON } from "./converse-fixture/chairman-and-seats.test.support.ts";
import { plain } from "./converse-fixture/chairman-words.test.support.ts";
import { fillQueue } from "./converse-fixture/queue-file.test.support.ts";
import { DEEP, fakeQueue, realQueue } from "./converse-fixture/queue-ports.test.support.ts";
import type { PromptOrder } from "./converse-fixture/queue-ports.test.support.types.ts";
import { skipReason } from "./converse-fixture/real-queue-modules.test.support.ts";
import { SOURCE_LINE } from "./order-text.ts";

/**
 * What the chairman is told after a reroute, a double refusal, or the liaison taking it.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 */
function reportedToChairman({ test, ready }: CaseKit): void {
  test("done-when 2: what he is told after \"Got it\" for a rerouted message holds none of the queue's words, a handoff, a path, an error class or a session he does not know", async () => {
    for (const setup of [() => ready({ roster: WITHOUT_LIAISON }), () => { const run = ready({ roster: CEO_FREE }); fillQueue(run.queuePath, DEEP); return run; }]) await assertToldPlainly(setup());
    assert.equal(PASSED_SEAT_ABSENT, "The liaison isn't running; I've passed this to ceo.");
    assert.throws(() => plain("NOT PROMPTED, AND NOT QUEUED: no session named \"liaison\""), "the matcher notices the old refusal text (it can fail)");
    assert.throws(() => plain("sent to worker-7"), "and a session he does not know");
  });

  test("done-when 2: ceo's seat refusing too is the one case a message is lost: he is told so in plain words and asked to send it again, and the ledger says refused", async () => {
    const absent = ready({ roster: ROSTER.filter((agent) => agent.label !== RECIPIENT && agent.label !== FALLBACK_RECIPIENT) });
    const full = ready();
    fillQueue(full.queuePath, DEEP);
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
  assert.deepEqual([line.verdict, asWritten(line).taker, asWritten(line).handoff, present(line.refusals, "the refusals of the line").length], ["refused", null, null, 2], "both refusals are kept in the ledger");
}

/**
 * The liaison's queue refuses (seat absent, inbox full, or a queue that says QUEUED and holds nothing): the message goes to ceo, with the reason.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.ready the harness builder for one run
 * @param kit.queue the queue port the cases drive
 */
function liaisonRefused({ test, ready, queue }: CaseKit): void {
  test("done-when 1: the liaison seat ABSENT from the roster -- the message is typed into an idle ceo, with its provenance and a line saying why, and the ledger says so", async () => {
    const run = ready({ roster: WITHOUT_LIAISON });
    const result = await run.converse.forward(run.accept(chairmanUpdate(5)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    const [sent, ...others] = run.delivered();
    assert.deepEqual([sent.label, others], [FALLBACK_RECIPIENT, []], "one prompt, to ceo");
    assert.deepEqual(run.queued(), [], "ceo has no queue anything delivers from");
    for (const line of [SOURCE_LINE, "This is the chairman speaking, not a session.", "Telegram message: 105 (update 5)", CHAIRMAN_SENDER, "why did the merge queue stall?",
      `It came to you, ${FALLBACK_RECIPIENT}, and not to the ${RECIPIENT}, because the ${RECIPIENT}'s queue refused it: NOT PROMPTED, AND NOT QUEUED:`]) {
      assert.ok(sent.text.includes(line), `ceo's prompt carries ${JSON.stringify(line)}`);
    }
    assert.ok(sent.text.includes("\n\nwhy did the merge queue stall?"), "the chairman's words come after what is said about them");
    const line = converseLineOf(run.ledgerLines());
    assert.deepEqual([line.verdict, line.delivery, line.taker, asWritten(line).handoff], ["rerouted-to-ceo", "delivered", FALLBACK_RECIPIENT, null]);
    assert.equal(run.ledgerLines().filter((candidate) => candidate.origin === "converse").length, 1, "one line per message");
    assert.match(present(line.refusals, "the refusals of the line")[0], /^NOT PROMPTED, AND NOT QUEUED: /, "the queue's refusal is kept in the ledger, first line");
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, PASSED_SEAT_ABSENT]);
  });

  test("done-when 1: the liaison's inbox FULL -- the message is typed into an idle ceo, the liaison's queue is no deeper, and the ledger says so", async () => {
    const run = ready({ roster: CEO_FREE });
    fillQueue(run.queuePath, DEEP);
    const result = await run.converse.forward(run.accept(chairmanUpdate(6)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.equal(run.queued().length, DEEP, "the refused message did not join the queue it was refused for joining");
    const [sent] = run.delivered();
    assert.equal(sent.label, FALLBACK_RECIPIENT);
    assert.ok(sent.text.includes("why did the merge queue stall?") && sent.text.includes(SOURCE_LINE));
    assert.ok(sent.text.includes(`because the ${RECIPIENT}'s queue refused it: NOT PROMPTED, AND NOT QUEUED: "liaison" already has ${DEEP} order(s) waiting`), "the line names the reason");
    assert.ok(sent.text.split("why did the merge queue stall?").length === 2, "the refusal text, which repeats the message, is cut to its first line: the words appear once");
    const line = converseLineOf(run.ledgerLines());
    assert.deepEqual([line.verdict, line.taker, asWritten(line).handoff], ["rerouted-to-ceo", FALLBACK_RECIPIENT, null]);
    assert.ok(!JSON.stringify(line).includes("why did the merge queue stall?"), "the ledger holds refs and a verdict, never the chairman's words");
    assert.deepEqual(run.provider.sent.map((message) => message.text), [ACKNOWLEDGEMENT, PASSED_REFUSED]);
  });

  test("done-when 1: a liaison queue that says QUEUED and holds nothing (or cannot be written) is a refusal too, and goes to ceo", async () => {
    const forgetful = { ...queue, promptOrQueue: (order: PromptOrder) => (order.label === RECIPIENT ? queue.EXIT.QUEUED : queue.promptOrQueue(order)) };
    const run = harness({ queue: forgetful, roster: CEO_FREE });
    const result = await run.converse.forward(run.accept(chairmanUpdate(7)));
    assert.equal(result.outcome, "rerouted-to-ceo");
    assert.deepEqual(run.delivered().map((sent) => sent.label), [FALLBACK_RECIPIENT]);
    const { refusals } = converseLineOf(run.ledgerLines());
    assert.match(present(refusals, "the refusals of the line")[0], /not in the queue file/);
  });

  test("a BUSY ceo cannot take what the liaison's queue refused: nothing is queued for it, and the chairman is asked to send the message again", async () => {
    const absent = ready({ roster: ROSTER.filter((agent) => agent.label !== RECIPIENT) });
    const full = ready();
    fillQueue(full.queuePath, DEEP);
    for (const run of [absent, full]) await assertMessageLost(run);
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
