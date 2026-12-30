import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";

import { STANCE } from "../../prompt-session/stance-declaration.ts";
import { asWritten } from "../ledger/ledger.ts";
import type { NoticeMessage } from "./index.types.ts";
import { CHAIRMAN, core, createConverse, createFakeProvider, messageUpdate, mint, notReached, readLedgerLines, scratch, tellingWhenUndelivered } from "./listen-fixture.test.support.ts";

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
