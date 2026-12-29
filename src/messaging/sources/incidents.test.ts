// @ts-check
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { observeIncidents } from "./incidents.ts";
import { driftReading, HOUR, iso, messenger, MINUTE, NOW, trunkRun } from "./incidents-fixture.ts";

describe("a reader that cannot read yields cannot-ask and NO event (done-when 4)", () => {
  const good = {
    readTrunkRuns: () => [trunkRun("failure", NOW - HOUR)],
    readGateUnit: () => ({ failed: true, failedAt: NOW - HOUR, lastRunAt: NOW - MINUTE, lastRecordAt: NOW - MINUTE }),
    readFleetState: () => ({ state: { "worker-a": NOW - HOUR } }),
    readCiRuns: () => [{ name: "pr-labels", status: "completed", created_at: iso(NOW - HOUR), updated_at: iso(NOW - HOUR), annotations: [{ message: "Resource not accessible by integration" }] }],
    readFleetDrift: () => driftReading([["a11y-worker-5", "Windows", "22631.6199", "26300.9711"]]),
  };

  test("POSITIVE CONTROL: with every read working all five incidents come back, unresolved", async () => {
    const lines: string[] = ([]);
    const seen = await observeIncidents({ now: () => NOW, log: (line) => { lines.push(line); }, readers: good });
    assert.deepEqual(seen.events.map((event) => event.key).toSorted((a, b) => a.localeCompare(b)), ["incident:ci-permission", "incident:fleet-down", "incident:fleet-drift", "incident:gate-crash", "incident:trunk-red"]);
    assert.ok(seen.events.every((event) => event.resolved === false));
    assert.deepEqual([seen.cannotAsk, lines], [[], []]);
  });

  for (const name of Object.keys(good)) {
    test(`${name} throwing: that kind has no event (not even a resolved one), one cannot-ask line, and the others still answer`, async () => {
      const lines: string[] = ([]);
      const readers = { ...good, [name]: () => { throw new Error("gh: HTTP 502"); } };
      const seen = await observeIncidents({ now: () => NOW, log: (line) => { lines.push(line); }, readers });
      assert.equal(seen.events.length, 4);
      assert.equal(seen.cannotAsk.length, 1);
      assert.match(lines[0], /^cannot-ask incident:[a-z-]+: .*HTTP 502/);
      const run = messenger();
      await run.tick(seen.events);
      assert.ok(run.provider.sent.every((message) => !message.text.startsWith("Cleared")), "a failed read is never a clear");
    });
  }

  test("a payload of the wrong shape is a failed read, not an empty one", async () => {
    const seen = await observeIncidents({ now: () => NOW, log: () => {}, readers: { ...good, readTrunkRuns: () => ({ workflow_runs: [] }) } });
    assert.equal(seen.cannotAsk[0].source, "incident:trunk-red");
    assert.equal(seen.events.some((event) => event.key === "incident:trunk-red"), false);
  });

  test("a reader that is not wired is named", async () => {
    const seen = await observeIncidents({ now: () => NOW, log: () => {}, readers: {} });
    assert.equal(seen.cannotAsk.length, 5);
    assert.match(seen.cannotAsk[0].reason, /readTrunkRuns/);
  });
});
