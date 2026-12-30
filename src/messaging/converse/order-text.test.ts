import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ACKNOWLEDGED_LINE, SPOKEN_PERSONA } from "../answers/spoken.ts";
import { kitFor } from "./converse-fixture.test.support.ts";
import type { CaseKit } from "./converse-fixture.test.support.types.ts";
import { START } from "./converse-fixture/queue-file.test.support.ts";
import { fakeQueue, realQueue } from "./converse-fixture/queue-ports.test.support.ts";
import { skipReason } from "./converse-fixture/real-queue-modules.test.support.ts";
import { provenanceText, SOURCE_LINE, spokenProvenanceText } from "./order-text.ts";

const WORDS = "what is ready";

/** A message the chairman wrote. */
const SAID = { kind: "message", messageId: 7, updateId: 3, userId: 1, chatId: 1, replyToMessageId: null, text: "the words" } as const;

/**
 * The provenance line the chairman's message is queued with.
 * @param kit the case group's kit
 * @param kit.test the test registrar that honours the suite's skip
 * @param kit.label the group's name, `fake` or `real`
 */
function provenanceCases({ test, label }: CaseKit): void {
  test(`${label}: provenanceText no longer tells the reader to avoid prompt:session (that is the liaison's brief, B3, and ceo is reached through it)`, () => {
    assert.ok(!/prompt:session/.test(provenanceText(SAID, START)));
  });

  test(`${label}: provenanceText names the source, the message, the time, and puts the chairman's words last`, () => {
    const text = provenanceText(SAID, START);
    assert.deepEqual(text.split("\n").slice(1, 4), [SOURCE_LINE, "Telegram message: 7 (update 3)", "Received: 2026-10-02T10:00:00.000Z"]);
    assert.ok(text.endsWith("\nthe words"));
  });
}

describe("fake queue port", () => {
  provenanceCases(kitFor(fakeQueue, "fake", false));
});

describe("real queue (prompt-session.ts)", () => {
  provenanceCases(kitFor(realQueue, "real", skipReason));
});

describe("a provider that acknowledges each spoken message aloud", () => {
  test("its orders swap the holding-line rule for being told the person already heard an acknowledgement; without it, the holding-line rule stays", () => {
    const accepted = { kind: "message", updateId: 1, userId: 1, chatId: 1, messageId: 1, replyToMessageId: null, text: WORDS } as const;
    const acknowledged = spokenProvenanceText(accepted, 0, { note: null, acknowledges: true });
    const plain = spokenProvenanceText(accepted, 0);
    assert.ok(acknowledged.includes(ACKNOWLEDGED_LINE));
    assert.equal(acknowledged.includes(SPOKEN_PERSONA.at(-1) as string), false);
    assert.ok(plain.includes(SPOKEN_PERSONA.at(-1) as string));
    assert.equal(plain.includes(ACKNOWLEDGED_LINE), false);
  });

  test("the acknowledged addendum asks for the answer only, with no second acknowledgement and no line announcing the work, and for progress in the background only past a minute", () => {
    const acknowledged = spokenProvenanceText({ kind: "message", updateId: 1, userId: 1, chatId: 1, messageId: 1, replyToMessageId: null, text: WORDS } as const, 0, { note: null, acknowledges: true });
    assert.match(acknowledged, /do not acknowledge it or announce the work again/);
    assert.match(acknowledged, /Send the answer, once, when you have it\./);
    assert.match(acknowledged, /Only if the work runs past a minute, send one short line in the background \(run_in_background\)/);
    assert.doesNotMatch(acknowledged, /first send a one-line reply naming what you are doing/, "the front already named the work");
  });
});
