// @ts-check

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HOUR, MINUTE, START, harness, request } from "./core-fixture.ts";

async function tickThenWait(run: ReturnType<typeof harness>, events: unknown[]) {
  await run.tick(events);
  run.clock.advance(3 * MINUTE);
}

describe("thirteen events in an hour send 12 messages and ONE digest naming the 13th (done-when 3)", () => {
  test("twelve are sent, the thirteenth is held for the digest and not dropped", async () => {
    const run = harness();
    for (let number = 1; number <= 13; number += 1) {
      await run.tick([request(100 + number, { firstSeenAt: run.clock.now() })]);
      run.clock.advance(3 * MINUTE);
    }
    assert.equal(run.provider.sent.length, 12);
    const held = run.lines().filter((line) => line.status === "digested");
    assert.equal(held.length, 1);
    assert.equal(held[0].key, "request:a11ign/a11ign#113");
  });

  test("once the hour has room, ONE digest goes out and names the 13th; it is never sent twice", async () => {
    const run = harness();
    const events = [];
    for (let number = 1; number <= 13; number += 1) {
      events.push(request(100 + number, { firstSeenAt: run.clock.now() }));
      await tickThenWait(run, events);
    }
    assert.equal(run.provider.sent.length, 12, "within the hour the digest has no room either");
    run.clock.set(START + HOUR);
    const decisions = await run.tick(events);
    assert.deepEqual(decisions.filter((decision) => decision.action.startsWith("digest")).map((decision) => decision.action), ["digest-sent"]);
    assert.equal(run.provider.sent.length, 13);
    const digest = run.provider.sent[12];
    assert.match(digest.text, /^1 notification held back by the hourly cap/);
    assert.match(digest.text, /row 113 needs the chairman/);
    assert.equal(digest.text.includes("row 112"), false, "it names only what was held");
    for (let later = 1; later <= 5; later += 1) {
      run.clock.advance(HOUR);
      await run.tick(events);
    }
    assert.equal(run.provider.sent.filter((message) => /held back/.test(message.text)).length, 1);
  });
});

describe("thirteen events in an hour send 12 messages and ONE digest naming the 13th (done-when 3)", () => {
  test("overflow of several events is still ONE digest line naming every one", async () => {
    const run = harness({ config: { rate: { hourlyCap: 2 } } });
    const events = [1, 2, 3, 4, 5].map((number) => request(200 + number));
    for (const event of events) {
      await run.tick([event]);
      run.clock.advance(5 * MINUTE);
    }
    assert.equal(run.provider.sent.length, 2);
    run.clock.set(START + HOUR + MINUTE);
    await run.tick([]);
    const digests = run.provider.sent.filter((message) => /held back/.test(message.text));
    assert.equal(digests.length, 1);
    for (const number of [3, 4, 5]) assert.match(digests[0].text, new RegExp(`row 20${number} needs`));
  });

  test("the hourly allowance survives a restart: it is what the ledger says went out", async () => {
    const run = harness({ config: { rate: { hourlyCap: 2 } } });
    const [first] = await run.tick([request(301)]);
    assert.equal(first.action, "sent");
    run.restart();
    run.clock.advance(MINUTE);
    await run.tick([request(302)]);
    run.restart();
    run.clock.advance(MINUTE);
    const [decision] = await run.tick([request(303)]);
    assert.equal(decision.action, "digested");
    assert.equal(run.provider.sent.length, 2);
  });

  test("a resolution before the digest goes out withdraws the entry, so the digest does not name what has cleared", async () => {
    const run = harness({ config: { rate: { hourlyCap: 1 } } });
    await run.tick([request(401)]);
    run.clock.advance(MINUTE);
    await run.tick([request(402), request(403)]);
    run.clock.advance(MINUTE);
    const [withdrawn] = await run.tick([request(402, { resolved: true })]);
    assert.equal(withdrawn.action, "withdrawn");
    run.clock.set(START + HOUR + MINUTE);
    await run.tick([]);
    const digest = run.provider.sent.find((message) => /held back/.test(message.text));
    assert.ok(digest, "the held-back digest was sent");
    assert.match(digest.text, /row 403/);
    assert.equal(digest.text.includes("row 402"), false);
  });

  test("the token bucket defers a burst instead of dropping it, and the next tick sends the rest", async () => {
    const run = harness();
    const burst = [1, 2, 3, 4, 5].map((number) => request(500 + number));
    const first = await run.tick(burst);
    assert.deepEqual(first.map((decision) => decision.action), ["sent", "sent", "sent", "deferred", "deferred"]);
    run.clock.advance(2000);
    const second = await run.tick(burst);
    assert.deepEqual(second.map((decision) => decision.action), ["duplicate", "duplicate", "duplicate", "sent", "sent"]);
    assert.equal(run.provider.sent.length, 5);
  });
});
