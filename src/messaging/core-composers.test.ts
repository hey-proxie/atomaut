// @ts-check
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { present } from "../lib/present.ts";
import { composeAnnouncementDigest } from "./answers/digest-text.ts";
import { composeDigest } from "./core.ts";
import { DAY, harness, HOUR, incident, request } from "./core-fixture.ts";

describe("the planner and the composers", () => {

  test("the ledger holds the text AS SENT, link included, so a reading of it needs nothing rebuilt", async () => {
    const run = harness();
    await run.tick([request(801)]);
    assert.equal(run.lines()[0].text, run.provider.sent[0].text);
    assert.ok(present(run.lines()[0].text, "the text of the line").endsWith("\nhttps://example.test/801"));
  });

  test("the digest says how many it could not fit, and never exceeds maxText", () => {
    const entries = Array.from({ length: 30 }, (_, index) => ({ key: `k${index}`, kind: "first", text: `event number ${index} with some words` }));
    const text = composeDigest(entries, 300);
    assert.ok(text.length <= 300);
    assert.match(text, /and \d+ more \(see the delivery log\)$/);
    assert.match(text, /^30 notifications held back/);
  });

  test("the announcements digest holds as many whole texts as fit in maxText, and says which", () => {
    const entries = ["a", "b", "c"].map((key) => ({ key, kind: "first", text: `${key} first\n${key} second` }));
    const two = "2 announcements held back by the hourly cap:\n(1 of 2)\na first\na second\n\n(2 of 2)\nb first\nb second";
    assert.deepEqual(composeAnnouncementDigest(entries, two.length), { text: two, covered: entries.slice(0, 2) });
    assert.deepEqual(composeAnnouncementDigest(entries, two.length - 1), { text: "a first\na second", covered: entries.slice(0, 1) });
    assert.equal(composeAnnouncementDigest(entries, 1000).covered.length, 3);
  });

  test("an announcement alone is cut only when it alone is too long", () => {
    const entries = [{ key: "a", kind: "first", text: "w".repeat(50) }, { key: "b", kind: "first", text: "short" }];
    assert.deepEqual(composeAnnouncementDigest(entries, 50), { text: "w".repeat(50), covered: entries.slice(0, 1) });
    assert.deepEqual(composeAnnouncementDigest(entries, 49), { text: `${"w".repeat(48)}…`, covered: entries.slice(0, 1) });
  });
});

describe("an event's actions reach a provider that draws buttons (a11ign/a11ign#3423)", () => {
  const actions = [{ label: "A: publish now", data: "ans:A" }, { label: "Later", data: "act:later" }];

  test("a first message, an update and a reminder carry them; the control is an event with none, whose message has no `actions` key at all", async () => {
    const run = harness({ config: { reminders: { max: 3, spacingMs: HOUR } } });
    await run.tick([request(901, { actions, state: "one" })]);
    await run.tick([request(901, { actions, state: "two" })]);
    run.clock.advance(DAY);
    await run.tick([request(901, { actions, state: "two" })]);
    assert.deepEqual(run.lines().map((line) => line.kind), ["first", "update", "reminder"], "the three kinds of send ran");
    for (const sent of run.provider.sent) assert.deepEqual(sent.actions, actions);
    await run.tick([incident()]);
    assert.equal("actions" in (run.provider.sent.at(-1) ?? {}) && run.provider.sent.at(-1)?.actions !== undefined, false);
  });

  test("a cleared notice carries none, whatever the event holds: it would answer a request that is gone", async () => {
    const run = harness();
    await run.tick([request(902, { actions })]);
    await run.tick([request(902, { actions, resolved: true })]);
    const cleared = run.provider.sent.at(-1);
    assert.match(cleared?.text ?? "", /^Cleared: /);
    assert.equal(cleared?.actions, undefined);
  });

  test("a provider that declares no buttons is handed none, and the message is still sent", async () => {
    const run = harness({ capabilities: { buttons: false } });
    await run.tick([request(903, { actions })]);
    assert.equal(run.provider.sent.length, 1);
    assert.equal(run.provider.sent[0].actions, undefined);
  });

  test("an event whose actions are not {label, data} strings is invalid, loudly, and the others behind it still go", async () => {
    const run = harness();
    const decisions = await run.tick([request(904, { actions: [{ label: "x" }] }), request(905)]);
    assert.deepEqual(decisions.map((decision) => decision.action), ["invalid", "sent"]);
  });
});

