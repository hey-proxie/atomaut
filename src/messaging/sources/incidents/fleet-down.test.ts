import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HOUR, MINUTE, NOW } from "../incidents-fixture.ts";
import { fleetDownEvents } from "./fleet-down.ts";
import type { FleetDownReading } from "./fleet-down.types.ts";
import { DEFAULT_INCIDENT_CONFIG } from "./thresholds.ts";

const config = DEFAULT_INCIDENT_CONFIG;

describe("the fleet down, from the state fleet-watch writes (done-when 5)", () => {
  test("workers non-ready past fleet-watch's threshold produce the event, naming them, oldest first", () => {
    const [event] = fleetDownEvents({ state: { "worker-b": NOW - 15 * MINUTE, "worker-a": NOW - 40 * MINUTE } }, NOW, config);
    assert.equal(event.key, "incident:fleet-down");
    assert.equal(event.resolved, false);
    assert.match(String(event.text), /2 workers.*worker-a, worker-b/);
    assert.equal(event.firstSeenAt, NOW - 40 * MINUTE + 10 * MINUTE);
  });

  test("an empty state, and a worker that has only just gone non-ready, do NOT", () => {
    assert.equal(fleetDownEvents({ state: {} }, NOW, config)[0].resolved, true);
    assert.equal(fleetDownEvents({ state: { "worker-a": NOW - 9 * MINUTE } }, NOW, config)[0].resolved, true);
  });

  test("a state file that stopped being written is not a reading of the fleet", () => {
    assert.throws(() => fleetDownEvents({ state: {}, writtenAt: NOW - 2 * HOUR }, NOW, config), /written/);
    assert.equal(fleetDownEvents({ state: {}, writtenAt: NOW - MINUTE }, NOW, config)[0].resolved, true);
  });

  test("a state that is not name-to-time cannot be read", () => {
    assert.throws(() => fleetDownEvents({ state: ([1]) as unknown as FleetDownReading["state"] }, NOW, config), /object/);
    assert.throws(() => fleetDownEvents({ state: { "worker-a": "soon" } }, NOW, config), /state\.worker-a/);
    assert.throws(() => fleetDownEvents((null) as unknown as FleetDownReading, NOW, config), /object/);
  });

  test("a list of more than five workers says how many more rather than naming them all", () => {
    const state = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`worker-${index}`, NOW - HOUR]));
    assert.match(String(fleetDownEvents({ state }, NOW, config)[0].text), /8 workers.*and 3 more/);
  });
});
