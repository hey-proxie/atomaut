import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { observeIncidents } from "./incidents.ts";
import { trunkRedEvents } from "./incidents/trunk-red.ts";
import { green, HOUR, messenger, MINUTE, NOW, trunkRun, unresolved } from "./incidents-fixture.ts";

const IMPACTS = new Map<string, string>([
  ["incident:trunk-red", "Impact: Nothing can merge."],
  ["incident:gate-crash", "Impact: No worker can be woken."],
  ["incident:fleet-down", "Impact: Captures are paused."],
  ["incident:ci-permission", "Impact: Pull requests waiting on the named workflows cannot get a passing check."],
  ["incident:fleet-drift", "Impact: A box off the pins manifest is out of capture until it reads as the manifest again."],
]);
const comment = (text: string, at: number = NOW - 25 * MINUTE) => ({ author: "a11ign-ai-workers", at, text });
/**
 * One run with the given readers in place, every other reader unresolved.
 * @param more the readers that replace the unresolved ones
 */
const observeWith = (more: Record<string, unknown>) => observeIncidents({ now: () => NOW, log: () => {}, readers: { ...unresolved, ...more } });
/**
 * The trunk-red event a run sends with the given readers in place, if it sends one.
 * @param more the readers that replace the unresolved ones
 */
async function trunkRedEventWith(more: Record<string, unknown>) {
  const events = await eventsWith(more);
  return events.find((event) => event.key === "incident:trunk-red");
}
/**
 * The events a run sends with the given readers in place.
 * @param more the readers that replace the unresolved ones
 */
async function eventsWith(more: Record<string, unknown>) {
  const { events } = await observeWith(more);
  return events;
}
/**
 * A sorted copy of the names, for comparing sets of them.
 * @param names the names to sort
 */
const sorted = (names: string[]) => names.toSorted((a, b) => a.localeCompare(b));
const lineOf = (event: Record<string, unknown>, name: string) => String(event.text).split("\n").find((line) => line.startsWith(`${name}:`));

describe("a sent incident says what it MEANS and what is being DONE (a11ign/a11ign#3424, #3419)", () => {
  test("(1) each of the five kinds carries its Impact line from the table", async () => {
    const { events } = await observeWith({ readFixRow: () => null });
    assert.equal(events.length, 5);
    for (const event of events) assert.equal(lineOf(event, "Impact"), IMPACTS.get(String(event.key)), String(event.key));
  });

  test("(2) with an open row and an org comment, Being done quotes the comment with its age, asked once per kind by the event's own key", async () => {
    const asked: string[] = ([]);
    const { events } = await observeWith({ readFixRow: (key: string) => { asked.push(key); return { number: 3500, comment: comment("re-running trunk on a fix") }; } });
    for (const event of events) assert.equal(lineOf(event, "Being done"), 'Being done: row #3500, a11ign-ai-workers 25m ago: "re-running trunk on a fix".');
    assert.deepEqual(sorted(asked), sorted(IMPACTS.keys().toArray()));
  });

  test("(2) the quote is the comment itself: a different comment and a different age give a different line, and a long one is cut", async () => {
    const [older] = await eventsWith({ readFixRow: () => ({ number: 3501, comment: comment("fix is in review", NOW - 3 * HOUR) }) });
    assert.equal(lineOf(older, "Being done"), 'Being done: row #3501, a11ign-ai-workers 3h 00m ago: "fix is in review".');
    const [long] = await eventsWith({ readFixRow: () => ({ number: 3502, comment: comment(`first line\n\n${"x".repeat(500)}`) }) });
    const line = String(lineOf(long, "Being done"));
    assert.match(line, /"first line x+…"\.$/, "one line, cut with an ellipsis");
    assert.ok(line.length < 300);
  });

  test("(2) an open row the org has not commented on says so, and is not `nobody`", async () => {
    const { events } = await observeWith({ readFixRow: () => ({ number: 3503 }) });
    assert.equal(lineOf(events[0], "Being done"), "Being done: row #3503 is open for this and the org has not commented on it yet.");
  });

  test("(3) with no row open, Being done says `nobody has picked this up yet`", async () => {
    const { events } = await observeWith({ readFixRow: () => null });
    for (const event of events) assert.equal(lineOf(event, "Being done"), "Being done: nobody has picked this up yet.");
  });

  test("(4) the cleared message carries how long it lasted, read from when the chairman was told, and asked for by key", async () => {
    const asked: string[] = ([]);
    const { events } = await observeIncidents({ now: () => NOW, log: () => {}, readers: { ...green, readEpisodeStart: (key: string) => { asked.push(key); return NOW - 90 * MINUTE; } } });
    assert.ok(events.every((event) => event.resolved === true), "positive control: all five are resolved events");
    for (const event of events) assert.match(String(event.text), /\nLasted: at least 1h 30m \(counted from the message that told you\)\.$/);
    assert.deepEqual(sorted(asked), sorted(IMPACTS.keys().toArray()));
  });

});

describe("a sent incident says what it MEANS and what is being DONE (a11ign/a11ign#3424, #3419)", () => {
  test("(4) a cleared message through the core says `Cleared:`, what cleared, and the duration; a started one has no Lasted line", async () => {
    const run = messenger();
    run.set(NOW + 31 * MINUTE);
    const red = await trunkRedEventWith({ readTrunkRuns: () => [trunkRun("failure", NOW)], readFixRow: () => null });
    await run.tick([red]);
    assert.doesNotMatch(run.provider.sent[0].text, /Lasted/);
    run.set(NOW + 2 * HOUR);
    const cleanRun = await observeIncidents({ now: () => NOW + 2 * HOUR, log: () => {}, readers: { ...green, readEpisodeStart: () => NOW + 31 * MINUTE } });
    const cleared = cleanRun.events.find((event) => event.key === "incident:trunk-red");
    await run.tick([cleared]);
    assert.match(run.provider.sent[1].text, /^Cleared: main is green again\.\nLasted: at least 1h 29m /);
  });

  test("(4) a duration nobody could read is `not known`, never a short one, and the cleared message is still sent", async () => {
    const lines: string[] = ([]);
    for (const readers of [{}, { readEpisodeStart: () => null }, { readEpisodeStart: () => { throw new Error("ledger: EACCES"); } }]) await assertLastedNotKnown(readers, lines);
    assert.match(lines[0], /^cannot-ask episode-start incident:[a-z-]+: .*EACCES/);
  });

  test("(5) a row read that fails says `I could not read it`, and the incident is still sent through the core", async () => {
    const lines: string[] = ([]);
    const { events, cannotAsk } = await observeIncidents({ now: () => NOW, log: (line) => { lines.push(line); }, readers: { ...unresolved, readFixRow: () => { throw new Error("gh: HTTP 502"); } } });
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
    const meant = await trunkRedEventWith({ readTrunkRuns: justRed, readFixRow: () => null });
    assert.ok(meant, "the trunk-red event is sent");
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

async function assertLastedNotKnown(readers: Record<string, unknown>, lines: string[]) {
  const { events } = await observeIncidents({ now: () => NOW, log: (line) => { lines.push(line); }, readers: { ...green, ...readers } });
  assert.equal(events.length, 5);
  for (const event of events) assert.match(String(event.text), /\nLasted: not known\.$/);
}
