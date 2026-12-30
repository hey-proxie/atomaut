import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { driftReading, HOUR, messenger, MINUTE, NOW } from "../incidents-fixture.ts";
import { fleetDriftEvents } from "./fleet-drift.ts";
import type { FleetDriftReading } from "./fleet-drift.types.ts";
import { DEFAULT_INCIDENT_CONFIG } from "./thresholds.ts";

const config = DEFAULT_INCIDENT_CONFIG;

const KINDS_OF_DIFFERENCE: [string, string | null, string][] = [
  ["Windows", "22631.6199", "26300.9711"], ["Edge", "155.0.1.1", "156.0.4314.42"], ["NVDA", "2025.3", "2026.1.1"],
  ["Worker code", "25bb45d9b38d7a62", "47dcd71db00697b3"], ["Worker code", null, "47dcd71db00697b3"],
];

describe("a box off the pins manifest, from control's hourly record (A11-205)", () => {
  for (const [field, has, wants] of KINDS_OF_DIFFERENCE) {
    test(`${field} ${has === null ? "unreported" : "different"}: one open event, naming the box and the field, starting when the record says it began`, () => {
      const [event] = fleetDriftEvents(driftReading([["a11y-worker-5", field, has, wants]]), NOW, config);
      assert.equal(event.key, "incident:fleet-drift");
      assert.equal(event.kind, "incident");
      assert.equal(event.resolved, false);
      assert.equal(event.firstSeenAt, NOW - 3 * HOUR, "the record's own start, never the time of the look");
      assert.equal(event.text, `The fleet is not on its pins manifest: 1 box off the pins manifest: a11y-worker-5 (${field}).`);
    });
  }

  test("a box with two differences is named once with both fields, and boxes are counted", () => {
    const [event] = fleetDriftEvents(driftReading([["a11y-worker-5", "Windows", "1", "2"], ["a11y-worker-5", "Worker code", "a", "b"], ["a11y-worker-2", "Worker code", "a", "b"]]), NOW, config);
    assert.match(String(event.text), /2 boxes off the pins manifest: a11y-worker-5 \(Windows, Worker code\), a11y-worker-2 \(Worker code\)\./);
  });

  test("more than five boxes says how many more rather than naming them all", () => {
    const differences = Array.from({ length: 8 }, (_, index): [string, string, string, string] => [`a11y-worker-${index}`, "Edge", "1", "2"]);
    const [drift] = fleetDriftEvents(driftReading(differences), NOW, config);
    assert.match(String(drift.text), /8 boxes.*and 3 more\./);
  });

  test("the text names boxes and fields and no address", () => {
    const [event] = fleetDriftEvents(driftReading(KINDS_OF_DIFFERENCE.map(([field, has, wants]): [string, string, string | null, string] => ["a11y-worker-5", field, has, wants])), NOW, config);
    assert.doesNotMatch(JSON.stringify(event), /\d+\.\d+\.\d+\.\d+:|:8765|\.local|\.lan/);
  });

  test("NEGATIVE CONTROL: a record with no difference resolves, and says so with the same key", () => {
    const [event] = fleetDriftEvents(driftReading([]), NOW, config);
    assert.equal(event.key, "incident:fleet-drift");
    assert.equal(event.resolved, true);
    assert.equal(event.firstSeenAt, NOW);
  });

  test("a manifest that could not be read keeps the incident open, and says no box was compared", () => {
    const [event] = fleetDriftEvents(driftReading([], { unreadable: true, firstSeenAt: NOW - HOUR }), NOW, config);
    assert.equal(event.resolved, false);
    assert.equal(event.firstSeenAt, NOW - HOUR);
    assert.match(String(event.text), /the pins manifest could not be read, so no box was compared/);
  });

  test("a box whose last known state was lost is not vouched for: the incident is open and names it, and a clear waits for the loss to end", () => {
    const [event] = fleetDriftEvents(driftReading([], { carryLost: ["a11y-worker-9", "a11y-worker-4"], firstSeenAt: NOW - HOUR }), NOW, config);
    assert.equal(event.resolved, false);
    assert.equal(event.firstSeenAt, NOW - HOUR);
    assert.equal(event.text, "The fleet is not on its pins manifest: the previous drift record could not be read, so what a11y-worker-9, a11y-worker-4 last read as is lost and they are not known to be on the manifest.");
    const [lost] = fleetDriftEvents(driftReading([], { carryLost: ["a11y-worker-9"], firstSeenAt: NOW - HOUR }), NOW, config);
    assert.match(String(lost.text), /last read as is lost and it is not known/);
    assert.equal(fleetDriftEvents(driftReading([]), NOW, config)[0].resolved, true, "NEGATIVE CONTROL: with nothing lost the same record clears");
  });

  test("nothing answered and nothing differed is no event: it neither opens nor clears", () => {
    assert.deepEqual(fleetDriftEvents(driftReading([], { reachable: 0 }), NOW, config), []);
  });

  test("a mirror older than two hours is not a reading of the fleet, and neither is a record the check stopped writing", () => {
    assert.throws(() => fleetDriftEvents(driftReading([], { readAt: NOW - 2 * HOUR - MINUTE }), NOW, config), /mirror is 2h 01m old/);
    assert.throws(() => fleetDriftEvents(driftReading([], { checkedAt: NOW - 3 * HOUR }), NOW, config), /record is 3h 00m old/);
    assert.equal(fleetDriftEvents(driftReading([], { readAt: NOW - 119 * MINUTE, checkedAt: NOW - 119 * MINUTE }), NOW, config)[0].resolved, true, "just inside two hours is read");
  });

  test("a failure with no start, and a reading that is not one, cannot be read", () => {
    assert.throws(() => fleetDriftEvents(driftReading([["a11y-worker-5", "Edge", "1", "2"]], { firstSeenAt: null }), NOW, config), /no time it began/);
    assert.throws(() => fleetDriftEvents((null) as unknown as FleetDriftReading, NOW, config), /list of differences/);
  });

});

describe("a box off the pins manifest: what a clear claims, and how old a reading may be (A11-205)", () => {
  test("a clear says how many boxes answered, and how many were not read: it claims no more than was read", () => {
    assert.equal(fleetDriftEvents(driftReading([], { reachable: 15 }), NOW, config)[0].text, "Every fleet box that answered (15 of 15) reads as the pins manifest again.");
    assert.equal(fleetDriftEvents(driftReading([], { reachable: 1 }), NOW, config)[0].text,
      "Every fleet box that answered (1 of 15) reads as the pins manifest again; 14 not read (no answer).");
  });

  test("a difference on a box that did not answer this hour says it is the last read", () => {
    const reading = driftReading([["a11y-worker-5", "Windows", "22631.6199", "26300.9711"], ["a11y-worker-2", "Edge", "155.0.1.1", "156.0.4314.42"]]);
    reading.differences[0].carried = true;
    assert.match(String(fleetDriftEvents(reading, NOW, config)[0].text), /a11y-worker-5 \(Windows, last read\), a11y-worker-2 \(Edge\)\./);
  });

  test("a mirror or a record dated well ahead of the clock is not a fresh reading either", () => {
    assert.throws(() => fleetDriftEvents(driftReading([], { readAt: NOW + 11 * MINUTE }), NOW, config), /mirror is dated 11m 00s in the future|mirror is dated .* in the future/);
    assert.throws(() => fleetDriftEvents(driftReading([], { checkedAt: NOW + HOUR }), NOW, config), /record is dated .* in the future/);
    assert.equal(fleetDriftEvents(driftReading([], { readAt: NOW + 5 * MINUTE }), NOW, config)[0].resolved, true, "a few minutes of clock skew is read");
  });

  test("through the core: open for 29 minutes sends nothing, 31 sends ONE message that names the box, and the clear sends ONE", async () => {
    const run = messenger();
    const lookAt = async (minutes: number, differences: [string, string, string | null, string][]) => {
      run.set(NOW + minutes * MINUTE);
      const reading = driftReading(differences, { firstSeenAt: differences.length === 0 ? null : NOW, readAt: NOW + minutes * MINUTE, checkedAt: NOW + minutes * MINUTE });
      await run.tick(fleetDriftEvents(reading, NOW + minutes * MINUTE, config));
    };
    const drifting: [string, string, string | null, string][] = [["a11y-worker-5", "Windows", "22631.6199", "26300.9711"]];
    for (const minutes of [0, 10, 29]) await lookAt(minutes, drifting);
    assert.equal(run.provider.sent.length, 0);
    for (const minutes of [31, 40]) await lookAt(minutes, drifting);
    assert.equal(run.provider.sent.length, 1);
    assert.match(run.provider.sent[0].text, /a11y-worker-5 \(Windows\)/);
    await lookAt(70, []);
    await lookAt(80, []);
    assert.equal(run.provider.sent.length, 2);
    assert.match(run.provider.sent[1].text, /^Cleared: Every fleet box that answered \(14 of 15\) reads as the pins manifest again; 1 not read \(no answer\)\./);
  });
});
