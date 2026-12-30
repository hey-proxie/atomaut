import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HOUR, iso, messenger, MINUTE, NOW, trunkRun } from "../incidents-fixture.ts";
import { trunkRedEvents } from "./trunk-red.ts";

/**
 * A messenger that ticks over the trunk-red events at each minute given, the run being red from NOW.
 * @param minutes the minutes after NOW at which it ticks
 */
async function observedAfter(...minutes: number[]) {
  const run = messenger();
  const red = [trunkRun("failure", NOW), trunkRun("success", NOW - HOUR)];
  for (const minute of minutes) {
    run.set(NOW + minute * MINUTE);
    await run.tick(trunkRedEvents(red, NOW + minute * MINUTE));
  }
  return run;
}

describe("trunk red, held down for 30 minutes (done-when 1)", () => {

  test("red for 29 minutes sends NOTHING", async () => {
    const held = await observedAfter(0, 10, 20, 29);
    assert.equal(held.provider.sent.length, 0);
  });

  test("red for 31 minutes sends ONE message, however many ticks see it", async () => {
    const run = await observedAfter(0, 29, 31, 33, 35);
    assert.equal(run.provider.sent.length, 1);
    assert.match(run.provider.sent[0].text, /main is red: trunk\.yml failed at abcdef0/);
    assert.match(run.provider.sent[0].text, /https:\/\/example\.test\/runs\//);
  });

  test("going green sends ONE cleared and no more", async () => {
    const run = await observedAfter(31);
    run.set(NOW + 40 * MINUTE);
    const green = trunkRedEvents([trunkRun("success", NOW + 39 * MINUTE), trunkRun("failure", NOW), trunkRun("success", NOW - HOUR)], NOW + 40 * MINUTE);
    await run.tick(green);
    await run.tick(green);
    assert.equal(run.provider.sent.length, 2);
    assert.match(run.provider.sent[1].text, /^Cleared: /);
  });

  test("POSITIVE CONTROL: a green main sends nothing at all, and red-then-green inside the hold-down sends nothing either", async () => {
    const run = messenger();
    await run.tick(trunkRedEvents([trunkRun("success", NOW - MINUTE)], NOW));
    await run.tick(trunkRedEvents([trunkRun("failure", NOW - 10 * MINUTE)], NOW));
    run.set(NOW + 5 * MINUTE);
    await run.tick(trunkRedEvents([trunkRun("success", NOW + 4 * MINUTE), trunkRun("failure", NOW - 10 * MINUTE)], NOW + 5 * MINUTE));
    assert.equal(run.provider.sent.length, 0);
  });

  test("the streak starts at the FIRST red of the run of reds, so a second red does not restart the 30 minutes", () => {
    const [event] = trunkRedEvents([trunkRun("failure", NOW), trunkRun("failure", NOW - 25 * MINUTE), trunkRun("success", NOW - HOUR)], NOW);
    assert.equal(event.firstSeenAt, NOW - 25 * MINUTE);
  });

  test("a cancelled or running run says nothing about main: it is looked through, in both directions", () => {
    const cancelled = { ...trunkRun("cancelled", NOW), conclusion: "cancelled" };
    const running = { status: "in_progress", conclusion: null as unknown as string, created_at: iso(NOW), updated_at: iso(NOW) };
    const [stillRed] = trunkRedEvents([cancelled, running, trunkRun("failure", NOW - 40 * MINUTE)], NOW);
    assert.equal(stillRed.resolved, false);
    const [stillGreen] = trunkRedEvents([cancelled, trunkRun("success", NOW - 40 * MINUTE)], NOW);
    assert.equal(stillGreen.resolved, true);
    assert.deepEqual(trunkRedEvents([cancelled, running], NOW), [], "no verdict at all is no event, not a clear");
  });
});
