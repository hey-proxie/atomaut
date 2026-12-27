/**
 * Nothing here reaches the network or a real `gh`.
 * ERASABLE TYPESCRIPT ONLY: node strips the types itself.
 * The live-process test uses the parent pid, since rstest's worker throws when `process.kill(pid, 0)` is asked about its own pid.
 * The phase test takes its finding instant from the real writer's own `phaseAt` stamp, since `phaseMarker` stamps it with the clock.
 */
import { afterEach, test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { forgetActivation } from "../plugins/active.ts";
import { inDirectory } from "./work-tick-health-fixture.ts";
import { SIGNALS } from "../org-health/thresholds.ts";
import { orgHealthOrders, orgHealthReadings } from "../org-health/fleet-build-readings.ts";
import { tickRecordReading, tickWallReading } from "../org-health/claim-and-tick-readings.ts";
import { tickHealthFooter } from "../trace/trace.ts";
import { ORG_HEALTH_CLASSES } from "../work-gate/org-health-suppression.ts";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";
import { TICK_KILLED, TICK_OVERRAN, TICK_RECORD_FILE, TICK_SLOW_SECONDS, isSlowTick, parseCostLines, percentile, readTickRecordState, tickHealthLine, tickHealthOf, tickRecordOf, tickRecordUnwrittenLine, isTickWallHigh, overranWakesOf } from "./work-tick-health.ts";
import assert from "node:assert/strict";

afterEach(() => forgetActivation());
const START = Date.parse("2026-10-04T21:40:04Z");

/**
 * A `tick-cost` line as `work-tick.ts` writes it, with only what the health reading reads.
 * @param wallS the tick's wall time, in seconds
 * @param extra fields that replace the line's own, such as `at`
 */
const costLine = (wallS: number, extra: Record<string, unknown> = {}) => ({
  at: START + wallS * 1000, wallMs: wallS * 1000, prestartMs: null, cpuMs: { self: 4000, children: 21_000 },
  phases: { startup: { wallMs: 900, cpuMs: 800 }, gate: { wallMs: wallS * 800, cpuMs: 15_000 }, wake: { wallMs: 700, cpuMs: 100 } }, ...extra,
});
const NOW = START + 3600_000;

test("#3567 CONTROL: a 60 s tick is not slow, and neither is one of exactly the limit", () => {
  assert.equal(TICK_SLOW_SECONDS, 180, "the limit is the row's named constant");
  assert.equal(isSlowTick(costLine(60)), false);
  assert.equal(isSlowTick(costLine(TICK_SLOW_SECONDS)), false, "over the limit, not at it");
  assert.equal(isSlowTick(costLine(181)), true);
  assert.equal(isSlowTick(costLine(100, { prestartMs: 90_000 })), true, "ExecStartPre counts toward the wall, because `TimeoutStartSec` counts it");
});

test("agent-org#1208: this tick's own line counts once when the cost file holds it and once when appending it failed", () => {
  const own = costLine(181);
  assert.equal(tickRecordOf([own], { now: NOW, current: own }).ticks, 1, "the file holds it: not counted twice");
  assert.equal(tickRecordOf([], { now: NOW, current: own }).ticks, 1, "the file does not: the tick's own line is still the record");
  assert.deepEqual(tickRecordOf([], { now: NOW }), { ticks: 0, p50Ms: null, p95Ms: null, slow: [] }, "no tick is `null`, never a zero");
});

test("agent-org#1208: percentiles are nearest-rank, and an empty list has none", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile(Array.from({ length: 100 }, (_unused, index) => index + 1), 95), 95);
});

test("agent-org#1208: lines of the cost file that are not cost lines (a cut first line, a blank) are skipped, not fatal", () => {
  const good = JSON.stringify(costLine(60));
  assert.equal(parseCostLines(`ms":123}\n\n${good}\n{"at":1}\n`).length, 1);
});

test("agent-org#1208: org-health's one line names the reason and since when, and there is none while the record is written", () => {
  assert.equal(tickRecordUnwrittenLine({ commentId: 1, row: null, unwritten: null }, NOW), null);
  const line = tickRecordUnwrittenLine({ commentId: null, row: null, unwritten: { since: NOW - 10 * 60_000, why: "gh: HTTP 403" } }, NOW);
  assert.match(line ?? "", /unwritten since 2026-10-04T22:30:04\.000Z \(10 min\): gh: HTTP 403\. Slow ticks are not being recorded and wake nobody\./);
});

test("agent-org#1208: an unreadable state file is an unwritten record, never a quiet one", () => inDirectory((directory) => {
  const path = join(directory, TICK_RECORD_FILE);
  writeFileSync(path, "{not json");
  assert.match(readTickRecordState(path, NOW).unwritten?.why ?? "", /not valid JSON/);
  assert.deepEqual(readTickRecordState(join(directory, "absent.json"), NOW), { commentId: null, row: null, unwritten: null }, "CONTROL: no file is nothing owed");
}));

const HEALTH_FACTS = { now: NOW, lastMergedAt: NOW - 600_000, work: null, redPrs: [], refusals: {}, drift: null, primarySince: null };
const UNWRITTEN = { commentId: null, row: null, unwritten: { since: NOW - 30 * 60_000, why: "gh: HTTP 403" } };

test("agent-org#1208: the reading is clear while the record is written and trips, with the reason and the first refusal's time, while it is not", () => {
  assert.equal(tickRecordReading({ now: NOW, state: { commentId: 5, row: null, unwritten: null } }).status, "clear");
  const tripped = tickRecordReading({ now: NOW, state: UNWRITTEN });
  assert.equal(tripped.status, "tripped");
  assert.match(tripped.detail, /unwritten since .*\(30 min\): gh: HTTP 403/);
  assert.equal(tripped.firstTrippedAt, UNWRITTEN.unwritten.since);
  assert.equal(tripped.discriminator, `${SIGNALS.TICK_RECORD_UNWRITTEN}@2026-10-04`, "one outage is one key for the day, however many ticks retry");
});

test("agent-org#1208: through `orgHealthReadings` an unwritten record is an order to ceo that names the reason, and a caller that does not ask adds no reading", () => {
  const orders = orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickRecord: UNWRITTEN } as never)).filter((order) => order.subject === SIGNALS.TICK_RECORD_UNWRITTEN);
  assert.deepEqual(orders.map((order) => order.session), ["ceo"]);
  assert.match(orders[0].prompt, /HTTP 403/);
  assert.doesNotMatch(orders[0].prompt, /undefined/);
  const quiet = orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickRecord: { commentId: 1, row: null, unwritten: null } } as never)).filter((order) => order.subject === SIGNALS.TICK_RECORD_UNWRITTEN);
  assert.deepEqual(quiet, [], "CONTROL: a written record orders nothing");
  const unasked = orgHealthOrders(orgHealthReadings(HEALTH_FACTS as never)).filter((order) => order.subject === SIGNALS.TICK_RECORD_UNWRITTEN);
  assert.deepEqual(unasked, []);
});

test("agent-org#1208: the class is a DIGEST, which rides the next order and wakes `ceo` only on churn: an unwritten record is never a wake per overrun", () => {
  assert.equal(ORG_HEALTH_CLASSES[SIGNALS.TICK_RECORD_UNWRITTEN].severity, "digest");
});

test("agent-org#1208: WIRING: the gate hands `orgHealthNow` the real record state, so the line is not dead for want of a fact (#2980's lesson)", () => {
  assert.match(workGateSource(), /readTickRecord: \(\) => readTickRecordState\(stateEntryPath\(TICK_RECORD_FILE\)\)/);
});

const HEALTH_NOW = NOW;
const ledgerLine = (agoMs: number, subject: string, cause = TICK_OVERRAN) => `${HEALTH_NOW - agoMs}\tceo/${cause}/${subject}\tceo`;

test("agent-org#1208: tick-overran wakes per day are counted by case from the ledger, a slow wake reads 0 once none is made, and the window is 24 h", () => {
  const ledger = [ledgerLine(60_000, `${TICK_KILLED}-1`), ledgerLine(2 * 3_600_000, `${TICK_KILLED}-2`), ledgerLine(25 * 3_600_000, `${TICK_KILLED}-3`),
    ledgerLine(60_000, "tick-slow-4"), ledgerLine(60_000, "ci-failed-5", "pr-ci"), "garbage", ""].join("\n");
  assert.deepEqual(overranWakesOf(ledger, { now: HEALTH_NOW }), { slow: 1, killed: 2 }, "the day-old killed wake and the other cause are outside it");
  assert.deepEqual(overranWakesOf(ledgerLine(60_000, `${TICK_KILLED}-1`), { now: HEALTH_NOW }), { slow: 0, killed: 1 }, "slow reads 0 when no slow wake was made");
});

test("agent-org#1208: the p50/p95 are read from the record's own cost file, and one line says them with the wakes per day", () => {
  const lines = [60, 70, 80, 90, 100, 110, 120, 130, 140, 250].map((seconds, index) => JSON.stringify({ ...costLine(seconds), at: HEALTH_NOW - (index + 1) * 60_000 }));
  const health = tickHealthOf({ costText: lines.join("\n"), ledgerText: ledgerLine(60_000, `${TICK_KILLED}-1`), now: HEALTH_NOW });
  assert.deepEqual([health.ticks, health.p50Ms, health.p95Ms, health.slow], [10, 100_000, 250_000, 1]);
  assert.deepEqual(health.wakes, { slow: 0, killed: 1 });
  assert.equal(isTickWallHigh(health), true,"p95 250 s is past the 180 s limit");
  assert.match(tickHealthLine(health), /over 10 ticks in 24 h: p50 100\.0 s, p95 250\.0 s \(limit 180 s; 1 over it, recorded on the standing row and waking nobody\); tick-overran wakes per day: slow 0, killed 1/);
  const unread = tickHealthOf({ costText: lines.join("\n"), ledgerText: null, now: HEALTH_NOW });
  assert.equal(unread.wakes, null, "an unreadable ledger is not a zero");
  assert.match(tickHealthLine(unread), /wakes per day: not read/);
});

test("agent-org#1208: the org-health wall reading is clear below the limit (and still carries the figures), trips once a day above it, and is a DIGEST", () => {
  const fast = tickHealthOf({ costText: [60, 70, 80].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"), ledgerText: "", now: HEALTH_NOW });
  const clear = tickWallReading({ day: "2026-10-04", health: fast });
  assert.equal(clear.status, "clear");
  assert.match(clear.detail, /p50 70\.0 s, p95 80\.0 s/);
  const slow = tickHealthOf({ costText: [60, 70, 200, 300].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"), ledgerText: "", now: HEALTH_NOW });
  const tripped = tickWallReading({ day: "2026-10-04", health: slow });
  assert.equal(tripped.status, "tripped");
  assert.equal(tripped.discriminator, `${SIGNALS.TICK_WALL_HIGH}@2026-10-04`);
  assert.equal(tickWallReading({ day: "2026-10-04", health: null }).status, "clear", "no cost file is the tick's own line to say, not this reading's");
  assert.equal(tickWallReading({ day: "2026-10-04", health: tickHealthOf({ costText: "", ledgerText: "", now: HEALTH_NOW }) }).status, "clear");
  assert.equal(ORG_HEALTH_CLASSES[SIGNALS.TICK_WALL_HIGH].severity, "digest");
  const orders = orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickHealth: slow } as never)).filter((order) => order.subject === SIGNALS.TICK_WALL_HIGH);
  assert.equal(orders.length, 1);
  assert.equal(orgHealthOrders(orgHealthReadings({ ...HEALTH_FACTS, tickHealth: fast } as never)).filter((order) => order.subject === SIGNALS.TICK_WALL_HIGH).length, 0);
});

test("agent-org#1208: the weekly report prints the same two figures from the same files, and says so when the cost file is unreadable", () => inDirectory((directory) => {
  writeFileSync(join(directory, "tick-cost.jsonl"), [60, 250].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"));
  writeFileSync(join(directory, "wake-ledger"), `${ledgerLine(60_000, `${TICK_KILLED}-1`)}\n`);
  const [line] = tickHealthFooter(directory, HEALTH_NOW);
  assert.match(line, /^TICK HEALTH \(last 24 h, the record's own cost file\): tick wall over 2 ticks in 24 h: p50 60\.0 s, p95 250\.0 s .*tick-overran wakes per day: slow 0, killed 1$/);
  assert.match(tickHealthFooter(join(directory, "absent"), HEALTH_NOW)[0], /^TICK HEALTH: not read: .*tick-cost\.jsonl could not be read$/);
}));
