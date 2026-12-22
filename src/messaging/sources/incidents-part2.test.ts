/**
 * Split out of `src/messaging/sources/incidents.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, describe, test } from "node:test";
import { observeIncidents, trunkRedEvents } from "./incidents.ts";

import {
  HOUR, MINUTE, NOW, assertLastedNotKnown, green, lineOf, messenger, observeWith, scratch,
  trunkRun, unresolved,
} from "./incidents.test.support.ts";

after(() => rmSync(scratch, { recursive: true, force: true }));

describe("a sent incident says what it MEANS and what is being DONE (a11ign/a11ign#3424, #3419)", () => {
  test("(4) a cleared message through the core says `Cleared:`, what cleared, and the duration; a started one has no Lasted line", async () => {
    const run = messenger();
    run.set(NOW + 31 * MINUTE);
    const [red] = (await observeWith({ readTrunkRuns: () => [trunkRun("failure", NOW)], readFixRow: () => null })).events.filter((event) => event.key === "incident:trunk-red");
    await run.tick([red]);
    assert.doesNotMatch(run.provider.sent[0].text, /Lasted/);
    run.set(NOW + 2 * HOUR);
    const [cleared] = (await observeIncidents({ now: () => NOW + 2 * HOUR, log: () => {}, readers: { ...green, readEpisodeStart: () => NOW + 31 * MINUTE } })).events.filter((event) => event.key === "incident:trunk-red");
    await run.tick([cleared]);
    assert.match(run.provider.sent[1].text, /^Cleared: main is green again\.\nLasted: at least 1h 29m /);
  });

  test("(4) a duration nobody could read is `not known`, never a short one, and the cleared message is still sent", async () => {
    const lines: string[] = /** @type {string[]} */ ([]);
    for (const readers of [{}, { readEpisodeStart: () => null }, { readEpisodeStart: () => { throw new Error("ledger: EACCES"); } }]) await assertLastedNotKnown(readers, lines);
    assert.match(lines[0], /^cannot-ask episode-start incident:[a-z-]+: .*EACCES/);
  });

  test("(5) a row read that fails says `I could not read it`, and the incident is still sent through the core", async () => {
    const lines: string[] = /** @type {string[]} */ ([]);
    const { events, cannotAsk } = await observeIncidents({ now: () => NOW, log: (line) => lines.push(line), readers: { ...unresolved, readFixRow: () => { throw new Error("gh: HTTP 502"); } } });
    assert.equal(events.length, 5);
    for (const event of events) assert.equal(lineOf(event, "Being done"), "Being done: I could not read it.");
    assert.deepEqual(cannotAsk, [], "the row read is not a reason to withhold the incident");
    assert.match(lines[0], /^cannot-ask fix-row incident:[a-z-]+: .*HTTP 502/);
    const run = messenger();
    run.set(NOW + 31 * MINUTE);
    await run.tick(events.filter((event) => event.key === "incident:trunk-red"));
    assert.match(run.provider.sent[0].text, /Being done: I could not read it\./);
  });

  test("(5) a reader that is not wired, and one that hands back a non-row, are `I could not read it` too", async () => {
    for (const readers of [{}, { readFixRow: () => undefined }, { readFixRow: () => ({ number: "3500" }) }, { readFixRow: () => ({ number: 3500, comment: { author: "x", at: "not a time", text: "t" } }) }]) {
      const { events } = await observeWith(readers);
      assert.equal(lineOf(events[0], "Being done"), "Being done: I could not read it.", JSON.stringify(readers));
    }
  });

  test("(6) the key, firstSeenAt and everything but the text are the bare event's, and the core still holds it down 30 minutes", async () => {
    const justRed = () => [trunkRun("failure", NOW)];
    const bare = trunkRedEvents(justRed(), NOW)[0];
    const [meant] = (await observeWith({ readTrunkRuns: justRed, readFixRow: () => null })).events.filter((event) => event.key === "incident:trunk-red");
    const { text: bareText, ...bareRest } = bare;
    const { text: meantText, ...meantRest } = meant;
    assert.deepEqual(meantRest, bareRest);
    assert.ok(String(meantText).startsWith(String(bareText)), "the original sentence is first and unedited");
    const run = messenger();
    run.set(NOW + 29 * MINUTE);
    await run.tick([meant]);
    assert.equal(run.provider.sent.length, 0, "29 minutes: still held");
    run.set(NOW + 31 * MINUTE);
    await run.tick([meant]);
    await run.tick([meant]);
    assert.equal(run.provider.sent.length, 1, "31 minutes: ONE message, however many ticks");
    assert.match(run.provider.sent[0].text, /Impact: Nothing can merge\.\nBeing done: nobody has picked this up yet\./);
  });
});
