// @ts-check
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import { createFakeProvider } from "../providers/fake-provider.ts";
import type { SpokenCapabilities } from "./reply-spoken.types.ts";
import { createReply } from "./reply.ts";
import { fixtureReaders, freshLedger, NOW, STAMP } from "./reply-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

function said({ spoken, maxText }: SpokenCapabilities) {
  const provider = createFakeProvider();
  const ledger = freshLedger();
  const { readers } = fixtureReaders();
  const reply = createReply({ send: (message) => provider.send(message), ledger, readers, now: () => NOW, spoken, maxText });
  return { provider, ledger, reply };
}

describe("HEY-68: a spoken reply", () => {
  const TEXT = "{{ready.count}} are ready, see https://example.test/board.";


  test("goes out with no stamp and no URL, and the ledger line keeps the time of the reads and the values", async () => {
    const run = said({ spoken: true });
    await run.reply.send(TEXT);
    assert.equal(run.provider.sent[0].text, "7 are ready, see.");
    const [line] = run.ledger.read();
    assert.deepEqual([line.spoken, line.asOf, line.text, line.values], [true, new Date(NOW).toISOString(), "7 are ready, see.", { "{{ready.count}}": "7" }]);
  });

  test("a written reply is unchanged", async () => {
    const run = said({});
    await run.reply.send(TEXT);
    assert.equal(run.provider.sent[0].text, `7 are ready, see https://example.test/board.\n\n${STAMP}`);
    assert.equal("spoken" in run.ledger.read()[0], false);
  });

  test("over maxText is refused, saying to shorten it, and nothing is sent", async () => {
    const run = said({ spoken: true, maxText: 10 });
    const result = await run.reply.send(TEXT);
    assert.ok(result.outcome === "refused");
    assert.equal(result.problems[0].reason, "the reply is 17 characters once the facts are in, over the 10 a spoken reply may be, so shorten it");
    assert.deepEqual([run.provider.sent, run.ledger.read()], [[], []]);
  });

  test("that is nothing but a link is refused rather than sent empty", async () => {
    const run = said({ spoken: true });
    const result = await run.reply.send("https://example.test/board");
    assert.ok(result.outcome === "refused");
    assert.match(result.problems[0].reason, /nothing to say aloud/);
    assert.deepEqual(run.provider.sent, []);
  });

  test("may say a count, a number in words and a state word in its own words, which a written reply may not, but a row number still comes from a placeholder", async () => {
    const words = "Fifteen of the 26 tickets are still in triage, and two look approved.";
    const spoken = said({ spoken: true });
    const spokenOutcome = await spoken.reply.send(words);
    assert.equal(spokenOutcome.outcome, "sent");
    assert.equal(spoken.provider.sent[0].text, words);
    const written = await said({}).reply.send(words);
    assert.ok(written.outcome === "refused");
    assert.deepEqual(written.problems.map((problem) => problem.reason.split(" outside", 1)[0]), ['"26" is a number', '"Fifteen" is a count in words', '"two" is a count in words', '"approved" is a state word']);
    const numbered = await said({ spoken: true }).reply.send("Look at #12 first.");
    assert.ok(numbered.outcome === "refused");
    assert.match(numbered.problems[0].reason, /"#12" is a row or pull request number outside a placeholder/);
  });

  test("cut short by an interrupt is ledgered as replied and interrupted", async () => {
    const run = said({ spoken: true });
    const send = run.provider.send;
    run.provider.send = async (message) => ({ ...(await send(message)), interrupted: true });
    await run.reply.send("All quiet.");
    const [line] = run.ledger.read();
    assert.deepEqual([line.status, line.interrupted], ["replied", true]);
  });
});
