// @ts-check

import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { describe, test } from "node:test";

import { HOUR, MINUTE, START, harness, incident, request } from "./core-fixture.ts";
import type { FullHour } from "./core-digest.types.ts";
import { auditLines } from "./ledger/audit.ts";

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

/** A harness with two destinations whose hour holds `cap` messages, and that many already sent. A `maxText` shortens what its provider takes. */
async function fullHour({ cap = 1, maxText }: FullHour = {}) {
  const run = harness({ config: { rate: { hourlyCap: cap } }, capabilities: { destinations: 2, ...(maxText === undefined ? {} : { maxText }) } });
  const filler = Array.from({ length: cap }, (_, index) => request(900 + index));
  await run.tick(filler);
  run.clock.advance(MINUTE);
  return run;
}

function announcement(name: string) {
  return { key: `summary:${name}`, kind: "summary", severity: "info", firstSeenAt: START, text: wholeText(name), links: [] };
}

const wholeText = (name: string) => `${name} heading\n${name} figures\n${name} footer`;

async function nextHour(run: ReturnType<typeof harness>, events: unknown[] = []) {
  run.clock.advance(HOUR + MINUTE);
  return run.tick(events);
}

const heldLine = (key: string, audience?: string) => JSON.stringify({ key, status: "digested", kind: "first", text: `${key} text`, audience, ts: new Date(START).toISOString() });

const coversOfSentDigests = (run: ReturnType<typeof harness>) => run.lines().filter((line) => line.kind === "digest" && line.status === "sent").map((line) => [line.audience, line.covers]);

describe("what the cap held back goes in one digest for each audience (HEY-463)", () => {
  test("a held announcement reaches the announcement destination as its own whole text, and nothing about it goes to the chairman's chat", async () => {
    const run = await fullHour();
    await run.tick([announcement("one")]);
    await nextHour(run);
    const [, digest, ...others] = run.provider.sent;
    assert.deepEqual([digest.text, digest.destination, others.length], [wholeText("one"), "announcement", 0]);
    assert.equal(run.provider.sent.filter((message) => message.destination === "ask" && message.text.includes("one")).length, 0);
  });

  test("two held announcements are one message, headed and numbered, each whole", async () => {
    const run = await fullHour();
    await run.tick([announcement("one"), announcement("two")]);
    await nextHour(run);
    assert.equal(run.provider.sent.length, 2);
    assert.equal(run.provider.sent[1].text, `2 announcements held back by the hourly cap:\n(1 of 2)\n${wholeText("one")}\n\n(2 of 2)\n${wholeText("two")}`);
  });

  test("a held ask and a held announcement make two digests, each covering only its own", async () => {
    const run = await fullHour({ cap: 2 });
    await run.tick([announcement("one"), request(950)]);
    await nextHour(run);
    const [asked, announced] = run.provider.sent.slice(2);
    assert.deepEqual([asked.text, asked.destination], ["1 notification held back by the hourly cap:\n- row 950 needs the chairman", "ask"]);
    assert.deepEqual([announced.text, announced.destination], [wholeText("one"), "announcement"]);
    assert.deepEqual(coversOfSentDigests(run), [["ask", ["request:a11ign/a11ign#950"]], ["announcement", ["summary:one"]]]);
    const keys = run.lines().filter((line) => line.kind === "digest").map((line) => line.key);
    assert.deepEqual(keys.map((key) => key.replace(/\d{4}-.*$/, "")), ["digest:", "digest:announcement:"]);
  });

  test("with room for one message the asks go, and the announcement waits without a digested line for the digest", async () => {
    const run = await fullHour();
    await run.tick([announcement("one"), request(950)]);
    await nextHour(run);
    assert.deepEqual(coversOfSentDigests(run).map(([audience]) => audience), ["ask"]);
    await nextHour(run);
    assert.deepEqual(coversOfSentDigests(run).map(([audience]) => audience), ["ask", "announcement"]);
    assert.equal(run.lines().filter((line) => line.status === "digested" && line.key.startsWith("digest:")).length, 0);
  });

  test("announcements that do not all fit go in successive digests, each once and whole", async () => {
    const run = await fullHour({ maxText: 150 });
    const names = ["one", "two", "three"];
    await run.tick(names.map((name) => announcement(name)));
    for (let hour = 0; hour < 4; hour += 1) await nextHour(run);
    const sent = run.provider.sent.slice(1).map((message) => message.text);
    assert.equal(sent.length, 2);
    for (const name of names) assert.equal(sent.filter((text) => text.includes(wholeText(name))).length, 1, name);
    assert.deepEqual(coversOfSentDigests(run).map(([, covers]) => covers), [["summary:one", "summary:two"], ["summary:three"]]);
  });

  test("a digest of summaries is silent, and one that also holds an incident is not", async () => {
    const quiet = await fullHour();
    await quiet.tick([announcement("one"), announcement("two")]);
    await nextHour(quiet);
    assert.equal(quiet.provider.sent[1].silent, true);
    const loud = await fullHour();
    await loud.tick([announcement("one"), incident({ firstSeenAt: START - HOUR })]);
    await nextHour(loud);
    assert.equal(loud.provider.sent[1].silent, false);
  });

  test("a held event observed again is held-back, also after a restart, and a duplicate once its digest has gone", async () => {
    const run = await fullHour();
    await run.tick([announcement("one")]);
    const [again] = await run.tick([announcement("one")]);
    run.restart();
    const [restarted] = await run.tick([announcement("one")]);
    assert.deepEqual([again.action, restarted.action], ["held-back", "held-back"]);
    const decisions = await nextHour(run, [announcement("one")]);
    assert.deepEqual(decisions.map((decision) => decision.action), ["digest-sent", "duplicate"]);
  });

  test("an announcement digest that fails to send leaves its entries pending, and the next tick sends them", async () => {
    const run = await fullHour();
    await run.tick([announcement("one")]);
    run.provider.failNext(new Error("down"));
    const failed = await nextHour(run);
    assert.deepEqual(failed.map((decision) => decision.action), ["digest-failed"]);
    const [sent] = await run.tick([]);
    assert.equal(sent.action, "digest-sent");
    assert.equal(run.provider.sent[1].text, wholeText("one"));
  });

  test("a new ask takes the free slot before a held announcement", async () => {
    const run = await fullHour();
    await run.tick([announcement("one"), announcement("two")]);
    const decisions = await nextHour(run, [announcement("three"), request(960, { firstSeenAt: START })]);
    assert.deepEqual(decisions.map((decision) => [decision.key, decision.action]), [["request:a11ign/a11ign#960", "sent"], ["summary:three", "digested"]]);
  });

  test("the audit flags an announcement that asks when it went out in a digest, and no release quoted in one", async () => {
    const run = await fullHour();
    const release = { key: "release:x", kind: "release", severity: "info", firstSeenAt: START, text: "notes: please reply?", links: [] };
    await run.tick([{ ...announcement("one"), text: "please reply" }, announcement("two"), release]);
    await nextHour(run);
    const digest = run.lines().find((line) => line.kind === "digest")!;
    assert.deepEqual(auditLines([digest]).misuses.map(({ misuse }) => [misuse.half, misuse.excerpt, misuse.messageRef]), [["announcement-question", "please reply", digest.providerMessageId]]);
    assert.deepEqual(auditLines([{ ...digest, status: "failed" }]).misuses, [], "a digest that did not go out told nobody anything");
  });

  test("a held line's own audience outranks the one its key's kind declares", async () => {
    const run = harness({ capabilities: { destinations: 2 } });
    appendFileSync(run.path, `${heldLine("mystery:old", "announcement")}\n`);
    run.restart();
    await run.tick([]);
    assert.deepEqual(coversOfSentDigests(run), [["announcement", ["mystery:old"]]]);
  });

  test("a malformed event is still recorded while an announcement waits", async () => {
    const run = await fullHour();
    await run.tick([announcement("one")]);
    const [decision] = await run.tick([{ key: "broken" }]);
    assert.deepEqual([decision.key, decision.action], ["broken", "invalid"]);
  });

  test("a digested line that names no audience takes its kind's, and ask when the kind is unknown", async () => {
    const run = harness({ capabilities: { destinations: 2 } });
    appendFileSync(run.path, `${heldLine("summary:old")}\n${heldLine("mystery:old")}\n`);
    run.restart();
    await run.tick([]);
    assert.deepEqual(coversOfSentDigests(run), [["ask", ["mystery:old"]], ["announcement", ["summary:old"]]]);
    assert.deepEqual(run.provider.sent.map((message) => message.silent), [false, true]);
  });
});
