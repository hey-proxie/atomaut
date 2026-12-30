// @ts-check

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { resolveConfig } from "./core/config.ts";
import { DAY, harness, HOUR, incident, MINUTE, request, START, tickAt } from "./core-fixture.ts";

describe("dedupe is by key, never by text (done-when 1)", () => {
  test("a key observed once IS sent: the positive control for every 'nothing was sent' below", async () => {
    const run = harness();
    const [decision] = await run.tick([request(1)]);
    assert.equal(decision.action, "sent");
    assert.equal(run.provider.sent.length, 1);
    assert.match(run.provider.sent[0].text, /row 1 needs the chairman/);
    assert.match(run.provider.sent[0].text, /https:\/\/example\.test\/1/, "the link rides with the text");
  });

  test("the same key observed on 100 ticks is sent ONCE", async () => {
    const run = harness();
    for (let tick = 0; tick < 100; tick += 1) {
      await run.tick([request(2)]);
      run.clock.advance(MINUTE);
    }
    assert.equal(run.provider.sent.length, 1);
    assert.equal(run.lines().length, 1, "100 observations are not 100 attempts: the 99 duplicates write no line");
  });

  test("a changed text under the same key is still the same fact", async () => {
    const run = harness();
    await run.tick([request(3, { text: "waiting 5 minutes" })]);
    run.clock.advance(MINUTE);
    await run.tick([request(3, { text: "waiting 6 minutes" })]);
    assert.equal(run.provider.sent.length, 1);
  });

  test("a different key is a different fact and is sent", async () => {
    const run = harness();
    await run.tick([request(4), request(5)]);
    assert.equal(run.provider.sent.length, 2);
  });

  test("it holds across a restart: the ledger is the memory, so a restarted watcher does not ask again", async () => {
    const run = harness();
    await run.tick([request(6)]);
    run.restart();
    run.clock.advance(MINUTE);
    await run.tick([request(6)]);
    assert.equal(run.provider.sent.length, 1);
  });
});

describe("an incident waits 30 minutes, unresolved (done-when 1)", () => {
  test("unresolved for 29 minutes is NOT sent, and at 30 IS", async () => {
    const run = harness();
    const [held] = await tickAt(run, START + 29 * MINUTE, [incident()]);
    assert.equal(held.action, "held");
    assert.equal(run.provider.sent.length, 0);
    assert.equal(run.lines().length, 0, "a held event is not an attempt");
    const [sent] = await tickAt(run, START + 30 * MINUTE, [incident()]);
    assert.equal(sent.action, "sent");
    assert.equal(run.provider.sent.length, 1);
  });

  test("one resolved at 20 minutes sends nothing at all, not even a 'cleared'", async () => {
    const run = harness();
    await tickAt(run, START + 10 * MINUTE, [incident()]);
    const [decision] = await tickAt(run, START + 20 * MINUTE, [incident({ resolved: true })]);
    assert.equal(decision.action, "resolved-before-sent");
    await tickAt(run, START + 40 * MINUTE, [incident({ resolved: true })]);
    assert.equal(run.provider.sent.length, 0);
    assert.equal(run.lines().length, 0);
  });

  test("one resolved AFTER it was sent produces ONE 'cleared', replying to the original, and then nothing more", async () => {
    const run = harness();
    const [sent] = await tickAt(run, START + 30 * MINUTE, [incident()]);
    assert.equal(sent.action, "sent");
    const [cleared] = await tickAt(run, START + 50 * MINUTE, [incident({ resolved: true })]);
    assert.equal(cleared.action, "cleared");
    assert.equal(run.provider.sent.length, 2);
    assert.match(run.provider.sent[1].text, /^Cleared: trunk is red/);
    assert.equal(run.provider.sent[1].replyTo, run.provider.sent[0].messageRef);
    await tickAt(run, START + 70 * MINUTE, [incident({ resolved: true }), incident()]);
    assert.equal(run.provider.sent.length, 2, "the episode is over: neither the resolved nor a stale re-observation sends again");
  });

  test("a recurrence after it cleared is a NEW episode and is held down again", async () => {
    const run = harness();
    await tickAt(run, START + 30 * MINUTE, [incident()]);
    await tickAt(run, START + 50 * MINUTE, [incident({ resolved: true })]);
    const again = START + 3 * HOUR;
    const [held] = await tickAt(run, again + 10 * MINUTE, [incident({ firstSeenAt: again })]);
    assert.equal(held.action, "held");
    const [sent] = await tickAt(run, again + 30 * MINUTE, [incident({ firstSeenAt: again })]);
    assert.equal(sent.action, "sent");
  });

  test("the hold-down is config: a request has none and the incident's can be moved", async () => {
    const run = harness({ config: { kinds: { incident: { holdDownMs: 5 * MINUTE } } } });
    run.clock.set(START + 5 * MINUTE);
    const [decided] = await run.tick([incident()]);
    assert.equal(decided.action, "sent");
    assert.equal(resolveConfig().kinds.incident.holdDownMs, 30 * MINUTE, "the default is the design's 30 minutes");
    assert.equal(resolveConfig({ kinds: { incident: { holdDownMs: 1 } } }).kinds.request.remind, true, "overriding one kind keeps the others");
  });
});

describe("a request is reminded at 24, 48 and 72 hours, then never until its state changes (done-when 2)", () => {
  test("sent at once, reminded exactly three times, 24 hours apart", async () => {
    const run = harness();
    for (let hour = 0; hour <= 6 * 24; hour += 1) {
      run.clock.set(START + hour * HOUR);
      await run.tick([request(10)]);
    }
    const sent = run.provider.sent;
    assert.equal(sent.length, 4, "the original plus three reminders over six days, and not a fifth");
    assert.deepEqual(sent.map((message) => /^Reminder \d of 3|^row 10 needs the chairman/.exec(message.text)?.[0]),
      ["row 10 needs the chairman", "Reminder 1 of 3", "Reminder 2 of 3", "Reminder 3 of 3"]);
    assert.deepEqual(run.lines().map((line) => (Date.parse(line.ts) - START) / HOUR), [0, 24, 48, 72]);
  });

  test("not a minute early", async () => {
    const run = harness();
    await run.tick([request(11)]);
    run.clock.set(START + DAY - MINUTE);
    await run.tick([request(11)]);
    assert.equal(run.provider.sent.length, 1);
  });

  test("a changed state is sent at once, and re-arms the reminders", async () => {
    const run = harness();
    for (let hour = 0; hour <= 4 * 24; hour += 1) {
      run.clock.set(START + hour * HOUR);
      await run.tick([request(12, { state: "needs:chairman" })]);
    }
    assert.equal(run.provider.sent.length, 4);
    const [updated] = await tickAt(run, START + 4 * DAY + HOUR, [request(12, { state: "needs:chairman answer:ceo" })]);
    assert.equal(updated.action, "updated");
    assert.equal(run.provider.sent.length, 5);
    const [reminded] = await tickAt(run, START + 5 * DAY + HOUR, [request(12, { state: "needs:chairman answer:ceo" })]);
    assert.equal(reminded.action, "reminded");
    assert.match(run.provider.sent[5].text, /^Reminder 1 of 3/, "the count restarted");
  });

  test("a summary is never reminded, and is the only silent message", async () => {
    const run = harness();
    const summary = { key: "summary:2026-10-02", kind: "summary", severity: "info", firstSeenAt: START, text: "yesterday: 14 merged", links: [] };
    await run.tick([summary, request(13)]);
    for (let day = 1; day <= 4; day += 1) {
      run.clock.set(START + day * DAY);
      await run.tick([summary]);
    }
    const summaries = run.provider.sent.filter((message) => /yesterday/.test(message.text));
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].silent, true);
    const request13 = run.provider.sent.find((message) => /row 13/.test(message.text));
    assert.ok(request13, "the request was sent");
    assert.equal(request13.silent, false, "no quiet hours: everything else notifies");
  });
});
