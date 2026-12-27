/**
 * `packages/agent-org/src/org-health.ts`, #2937: TWO MORE QUESTIONS THE GATE ASKS ABOUT THE ORG -- a fleet that has captured nothing for a day while something waits for it,
 * and two copies of the same file that have stopped being the same.
 *
 * THE THRESHOLD IS WRITTEN OUT AS 24 HOURS HERE, NEVER AS `FLEET_IDLE_HOURS`: a test built from the constant moves with it (`org-health.test.ts`'s rule, for its reason).
 *
 * POSITIVE CONTROLS. The idle fleet is replayed as the chairman described it: zero captures for 4.9 days with a `fleet-gated` row waiting. The copies' control is a
 * RECORDED `isolation-gate.mjs.txt` pair (`fixtures/org-health-fleet-and-copies/`, the shape of the real one -- a header naming two import lines -- under a `.txt` suffix, so no tool that walks the tree's modules reads it as one), with ONE BYTE changed: every
 * "does not trip" below is only worth anything because that does. The pairs are read clean first, so the control is not true for the wrong reason. THAT THE REAL
 * `lib/` COPIES MATCH A11IGN'S ORIGINALS IS A11IGN'S INVARIANT (its `agent-org-outward-edges.test.ts` applies each sanctioned edit exactly), and moved there (#3233):
 * read against a11ign's live tree, an edit to an original turned this suite red for a change that touched neither side.
 *
 * MUTATIONS, each run by hand and each recorded on the row: drop the `something is waiting` condition from `fleetIdleReading` (the idle-nobody-needs test goes red and
 * only it), and compare a pair with itself in `judgePair` (the control goes red, and the "differs" test with it).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { FLEET_IDLE_HOURS } from "../../org-health/thresholds.ts";
import { fleetIdleReading } from "../../org-health/overdue-readings.ts";

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-10-02T12:00:00Z");
const WAITING = { rows: [2870], labJobs: [] as string[] };
const NOTHING_WAITING = { rows: [] as (number | string)[], labJobs: [] as string[] };
const IDLE_FOR_A_DAY = { captures24h: 0, lastCaptureAt: NOW - 24 * HOUR_MS };

test("the idle window is the chairman's 24 hours, written out here and pinned to the export", () => {
  assert.equal(FLEET_IDLE_HOURS, 24);
});

test("fleet idle: zero captures for 24 h with a row waiting TRIPS, and the detail carries the count and the last-capture time", () => {
  const reading = fleetIdleReading({ now: NOW, fleet: IDLE_FOR_A_DAY, waiting: WAITING });
  assert.equal(reading.status, "tripped");
  assert.equal(reading.signal, "fleet-idle-while-work-waits");
  assert.match(reading.detail, /^0 captures in the last 24 h/, "the count");
  assert.match(reading.detail, /2026-10-01T12:00:00Z/, "the last capture's time");
  assert.match(reading.detail, /#2870/, "what waits");
  assert.equal(reading.firstTrippedAt, NOW, "the last capture plus 24 h, derived rather than remembered");
});

test("fleet idle: a lab job waiting trips it as a row does, and the chairman's 4.9 days is the same reading with a larger age", () => {
  assert.equal(fleetIdleReading({ now: NOW, fleet: IDLE_FOR_A_DAY, waiting: { rows: [], labJobs: ["corpus-recapture"] } }).status, "tripped");
  const days = fleetIdleReading({ now: NOW, fleet: { captures24h: 0, lastCaptureAt: NOW - 118 * HOUR_MS }, waiting: WAITING });
  assert.equal(days.status, "tripped");
  assert.match(days.detail, /\(118 h ago\)/);
});

test("fleet idle: the SAME idleness with nothing waiting is clear -- an idle fleet nobody needs is healthy", () => {
  assert.equal(fleetIdleReading({ now: NOW, fleet: IDLE_FOR_A_DAY, waiting: NOTHING_WAITING }).status, "clear");
});

test("fleet idle: exactly 24 h trips and one millisecond under does not, the window is tested BEFORE what waits, and a capture inside it is clear", () => {
  assert.equal(fleetIdleReading({ now: NOW, fleet: { captures24h: 0, lastCaptureAt: NOW - 24 * HOUR_MS }, waiting: WAITING }).status, "tripped");
  const under = fleetIdleReading({ now: NOW, fleet: { captures24h: 0, lastCaptureAt: NOW - 24 * HOUR_MS + 1 }, waiting: WAITING });
  assert.equal(under.status, "unknown", "zero captures beside a last capture inside the window contradicts itself: said so, believed neither way");
  assert.match(under.detail, /zero captures in the window and a last capture inside it/);
  assert.equal(fleetIdleReading({ now: NOW, fleet: { captures24h: 3, lastCaptureAt: NOW - HOUR_MS }, waiting: null }).status, "clear",
    "a refused waiting read cannot turn a fleet that captured into an unknown");
});

test("fleet idle: an UNREADABLE fleet is unknown, never idle, whatever waits; and an unread waiting list is unknown too", () => {
  const refused = fleetIdleReading({ now: NOW, fleet: null, waiting: WAITING });
  assert.equal(refused.status, "unknown");
  assert.match(refused.detail, /could not be read, so it is not known to be idle/);
  const unasked = fleetIdleReading({ now: NOW, fleet: IDLE_FOR_A_DAY, waiting: null });
  assert.equal(unasked.status, "unknown");
  assert.match(unasked.detail, /what waits for it was not read/);
});

test("fleet idle: with no last-capture time the discriminator is keyed on WHAT WAITS, so a row joining is a new question and the same set is the same one", () => {
  const first = fleetIdleReading({ now: NOW, fleet: { captures24h: 0, lastCaptureAt: null }, waiting: { rows: [2870], labJobs: [] } });
  const again = fleetIdleReading({ now: NOW + HOUR_MS, fleet: { captures24h: 0, lastCaptureAt: null }, waiting: { rows: [2870], labJobs: [] } });
  const joined = fleetIdleReading({ now: NOW, fleet: { captures24h: 0, lastCaptureAt: null }, waiting: { rows: [2870, 2871], labJobs: [] } });
  assert.equal(first.status, "tripped");
  assert.equal(first.firstTrippedAt, undefined);
  assert.equal(first.discriminator, again.discriminator);
  assert.notEqual(first.discriminator, joined.discriminator);
  assert.match(first.detail, /never recorded/);
});
