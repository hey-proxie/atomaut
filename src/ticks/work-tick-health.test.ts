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
import { tickHealthFooter } from "../trace/trace.ts";
import { ORG_HEALTH_CLASSES } from "../work-gate/org-health-suppression.ts";
import { TICK_KILLED, TICK_OVERRAN, TICK_SLOW_SECONDS, isSlowTick, parseCostLines, percentile, tickHealthLine, tickHealthOf, tickRecordOf, isTickWallHigh, overranWakesOf } from "./work-tick-health.ts";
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

test("agent-org#1208: the class is a DIGEST, which rides the next order and wakes `ceo` only on churn: an unwritten record is never a wake per overrun", () => {
  assert.equal(ORG_HEALTH_CLASSES[SIGNALS.TICK_RECORD_UNWRITTEN].severity, "digest");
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

test("agent-org#1208: the weekly report prints the same two figures from the same files, and says so when the cost file is unreadable", () => inDirectory((directory) => {
  writeFileSync(join(directory, "tick-cost.jsonl"), [60, 250].map((s, i) => JSON.stringify({ ...costLine(s), at: HEALTH_NOW - (i + 1) * 60_000 })).join("\n"));
  writeFileSync(join(directory, "wake-ledger"), `${ledgerLine(60_000, `${TICK_KILLED}-1`)}\n`);
  const [line] = tickHealthFooter(directory, HEALTH_NOW);
  assert.match(line, /^TICK HEALTH \(last 24 h, the record's own cost file\): tick wall over 2 ticks in 24 h: p50 60\.0 s, p95 250\.0 s .*tick-overran wakes per day: slow 0, killed 1$/);
  assert.match(tickHealthFooter(join(directory, "absent"), HEALTH_NOW)[0], /^TICK HEALTH: not read: .*tick-cost\.jsonl could not be read$/);
}));
