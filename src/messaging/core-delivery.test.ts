// @ts-check

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createLedger } from "./ledger/ledger.ts";
import { HOUR, MINUTE, START, harness, request, tickAt } from "./core-fixture.ts";
import type { EventSupplier } from "./core-delivery.types.ts";

const release = () => ({ key: "release:example/project@v1.0.0", kind: "release", severity: "info", firstSeenAt: START, text: "project 1.0.0 is out", links: [] });
const incident = () => ({ key: "incident:trunk-red", kind: "incident", severity: "critical", firstSeenAt: START, text: "main is red", links: [] });

describe("HEY-68: a spoken provider is sent what can be said", () => {
  test("an event goes out without its URLs and links, and the ledger holds what was said", async () => {
    const run = harness({ capabilities: { spoken: true } });
    const [decision] = await run.tick([request(1, { text: "row 1 needs you, see https://example.test/1" })]);
    assert.equal(decision.action, "sent");
    assert.equal(run.provider.sent[0].text, "row 1 needs you, see");
    assert.equal(run.lines()[0].text, "row 1 needs you, see");
    const written = harness();
    await written.tick([request(1, { text: "row 1 needs you, see https://example.test/1" })]);
    assert.equal(written.provider.sent[0].text, "row 1 needs you, see https://example.test/1\nhttps://example.test/1", "a written provider is sent what it always was");
  });

  test("a text that was nothing but a link is named by its key, and not refused on every tick", async () => {
    const run = harness({ capabilities: { spoken: true } });
    const [decision] = await run.tick([request(2, { text: "https://example.test/2" })]);
    assert.equal(decision.action, "sent");
    assert.equal(run.provider.sent[0].text, "request:a11ign/a11ign#2");
  });

  test("a cleared notice says its outcome without the URL", async () => {
    const run = harness({ capabilities: { spoken: true } });
    await run.tick([request(3)]);
    await tickAt(run, START + MINUTE, [request(3, { resolved: true, text: "done in https://example.test/pull/3" })]);
    assert.equal(run.provider.sent[1].text, "Cleared: done in");
    assert.equal(run.lines()[1].outcome, "done in");
  });

  test("a spoken provider keeps no pinned list and ticks nothing, though it says it can edit and pin", async () => {
    const run = harness({ capabilities: { spoken: true, edit: true, pin: true } });
    await run.tick([request(4)]);
    assert.equal(run.provider.sent.length, 1);
    assert.deepEqual(run.provider.pinned, []);
  });

  test("a send an interrupt cut short is ledgered as sent and interrupted", async () => {
    const run = harness();
    const send = run.provider.send;
    run.provider.send = async (message) => ({ ...(await send(message)), interrupted: true });
    await run.tick([request(5)]);
    assert.deepEqual([run.lines()[0].status, run.lines()[0].interrupted], ["sent", true]);
  });
});

describe("HEY-340: a release message that keeps failing is given up, and said once", () => {
  const TICK = 5 * MINUTE;

  async function failing(run: ReturnType<typeof harness>, events: EventSupplier, ticks: number) {
    const actions: string[] = [];
    for (let tick = 0; tick < ticks; tick += 1) actions.push(await failOnce(run, events()));
    return actions;
  }

  async function failOnce(run: ReturnType<typeof harness>, events: unknown[]) {
    run.provider.failNext(new Error("neither ffplay nor afplay is on PATH"));
    const [decision] = await run.tick(events);
    run.clock.advance(TICK);
    return decision.action;
  }

  test("the 20th failure is the last send; then one given-up line, and nothing on later ticks or after a restart", async () => {
    const run = harness();

    const actions = await failing(run, () => [release()], 20);
    assert.deepEqual(new Set(actions), new Set(["failed"]));
    const [given] = await run.tick([release()]);
    assert.equal(given.action, "given up after 20 failed tries (Error: neither ffplay nor afplay is on PATH)");
    run.restart();
    const [after] = await run.tick([release()]);

    assert.equal(after.action, "abandoned");
    assert.equal(run.lines().filter((line) => line.status === "given-up").length, 1);
    assert.equal(run.lines().length, 21);
  });

  test("a release that is only deferred is given up 24 hours after the first deferral", async () => {
    const run = harness();
    createLedger({ path: run.path, now: () => START }).append({ key: release().key, status: "deferred", provider: "fake" });
    run.restart();

    const [early] = await tickAt(run, START + 24 * HOUR - MINUTE, [release()]);
    assert.equal(early.action, "sent", "POSITIVE CONTROL: before 24 hours it is still sent");

    const other = harness();
    createLedger({ path: other.path, now: () => START }).append({ key: release().key, status: "deferred", provider: "fake" });
    other.restart();
    const [late] = await tickAt(other, START + 24 * HOUR, [release()]);
    assert.equal(late.action, "given up after 0 failed tries");
    assert.equal(other.provider.sent.length, 0);
  });

  test("an incident that fails 30 times is still tried", async () => {
    const run = harness({ config: { kinds: { incident: { holdDownMs: 0 } } } });

    const actions = await failing(run, () => [incident()], 30);

    assert.deepEqual(new Set(actions), new Set(["failed"]));
  });
});
