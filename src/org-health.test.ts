// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: isAppLogin -- every input is handed in (`io`, `facts`, `options`, a throwaway state directory); the only reach to `isAppLogin` is `ledgerSpender`, which none of these tests calls, and nothing reaches GitHub, git or herdr
/**
 * The bar takes the higher of the hour and the day's hourly mean, since a zero hour alone would set it at the org's base rate.
 * A day unread, or less than half recorded, has no baseline, so today's rule stands.
 * A signal first recorded inside the hour before a flag has zero events for its unrecorded part, so its `before` is a number and the bar is `minRise`.
 * A signal with an older sample but a gap in the hour before has no baseline, so its `before` is unknown.
 * The board truth count is the offers the tick made, and `null` is unknown, never zero.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CANARY_STATE_FILE } from "./org-health/claim-and-tick-readings.ts";
import { DEFAULT_CANARY_OPTIONS, evaluateFlag, machineryCanaryTick, machineryValues, signalReading, withMachineryFlag, type CanaryFacts, type CanaryIo } from "./org-health.ts";
import { MACHINERY_SIGNALS } from "./org-health/hold-and-rerun-readings.ts";
import { machineryFlagOn, orgHealthTick, parseCanaryState, type CanarySample } from "./org-health/fleet-build-readings.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ON = Date.parse("2026-10-13T14:38:00Z");
const CLAIMS = MACHINERY_SIGNALS.CLAIMS_REFUSED;
const OPTIONS = { ...DEFAULT_CANARY_OPTIONS };
const FLAG = "rows.closedUnderOpenHalf";

/**
 * One hour of samples ending `hoursBefore` hours before the flag was turned on: `0` for the quiet hour, `perHour` for every other.
 * @param hoursBefore how many hours before the flag's start the hour ends
 * @param value the refusals counted in that hour, or `null` when the signal was not read
 */
const hourSample = (hoursBefore: number, value: number | null): CanarySample => ({
  from: ON - (hoursBefore + 1) * HOUR, to: ON - hoursBefore * HOUR, values: { [CLAIMS]: value },
});

/** The day before the flag: 24 hours, the one before quiet at `0` and the other 23 at `perHour`. */
const dayBefore = (perHour: number): CanarySample[] => Array.from({ length: 24 }, (_, k) => hourSample(k, k === 0 ? 0 : perHour));

const after = (count: number, minutes = 34): CanarySample => ({ from: ON, to: ON + minutes * MINUTE, values: { [CLAIMS]: count } });

const read = (samples: CanarySample[], count: number) =>
  signalReading({ signal: CLAIMS, samples: [...samples, after(count)], onAt: ON, now: ON + 34 * MINUTE, options: OPTIONS });

test("#5444 (1) 0 BEFORE, 3 AFTER, A DAY AT 3 AN HOUR: `ok`, and the detail names the baseline", () => {
  const reading = read(dayBefore(3), 3);
  assert.equal(reading.status, "ok", reading.detail);
  assert.equal(reading.before, 0, "the hour before is still reported as it was");
  assert.match(reading.detail, /0 in the hour before; 24 h mean 2\.9\/h is the baseline, 3 since \(34 min\): stayed under 5\.9/);
});

test("#5444 (2) 0 BEFORE, 20 AFTER, THE SAME DAY: still `degraded`, the storm the canary exists to catch", () => {
  const reading = read(dayBefore(3), 20);
  assert.equal(reading.status, "degraded", reading.detail);
  assert.match(reading.detail, /reached 5\.9 \(2x and \+3\)/);
});

test("#5444 (3a) A DAY UNREAD: today's rule stands, so 3 after a quiet hour is `degraded`", () => {
  const reading = read([hourSample(0, 0)], 3);
  assert.equal(reading.status, "degraded", reading.detail);
  assert.doesNotMatch(reading.detail, /24 h mean/);
});

test("#5444 (3b) A DAY LESS THAN HALF RECORDED: no baseline from it, so today's rule stands", () => {
  const tenHours = Array.from({ length: 10 }, (_, k) => hourSample(k, k === 0 ? 0 : 3));
  const reading = read(tenHours, 3);
  assert.equal(reading.status, "degraded", reading.detail);
  assert.doesNotMatch(reading.detail, /24 h mean/);
});

test("#5444 (4) THROUGH THE TICK: a quiet hour after a day at 3 an hour does not revert the flag, and the samples reach back a day", () => {
  const refusals: number[] = [];
  for (let hour = -24; hour <= -2; hour += 1) refusals.push(ON + (hour * 60 + 10) * MINUTE, ON + (hour * 60 + 30) * MINUTE, ON + (hour * 60 + 50) * MINUTE);
  const files = new Map<string, string>();
  const filed: string[] = [];
  const io: CanaryIo = {
    read: (path) => files.get(path) ?? null,
    write: (path, text) => { files.set(path, text); },
    fileIncident: (title) => { filed.push(title); return "https://github.com/a11ign/a11ign/issues/1"; },
    log: () => {},
  };
  const dir = "/state";
  const facts = (refusalsAt: number[]): CanaryFacts => ({ claimRefusals: refusalsAt.map((at) => ({ at, reason: "B4" })), unread: [], deferredWakes: 0, unarmed: [], releaseRuns: { runs: [] } as any });
  const tickAt = (minute: number, refusalsAt: number[]) => machineryCanaryTick({ now: ON + minute * MINUTE, facts: facts(refusalsAt), suppressed: [], dir, options: OPTIONS, io });
  const state = () => parseCanaryState(files.get(`${dir}/${CANARY_STATE_FILE}`) ?? null);

  for (let minute = -1440; minute <= -10; minute += 10) tickAt(minute, refusals);
  const earliest = state().samples[0];
  assert.ok(earliest.from <= ON - 24 * HOUR, `the samples reach back a day (earliest from ${new Date(earliest.from).toISOString()})`);

  files.set(`${dir}/${CANARY_STATE_FILE}`, JSON.stringify(withMachineryFlag(state(), { name: FLAG, on: true, signals: [CLAIMS] })));
  tickAt(0, refusals);
  for (const minute of [10, 20, 30]) {
    refusals.push(ON + (minute - 5) * MINUTE);
    tickAt(minute, refusals);
  }

  assert.equal(machineryFlagOn(state(), FLAG), true, "THE FLAG STAYS ON");
  assert.equal(filed.length, 0, "no incident");
  const reading = state().flags[FLAG].readings.find((r) => r.signal === CLAIMS);
  assert.equal(reading?.status, "ok", reading?.detail);
  assert.match(reading?.detail ?? "", /24 h mean/);
});

test("a signal first recorded inside the hour before the flag reads a number for before", () => {
  const sixMinutesBefore = (value: number | null): CanarySample => ({ from: ON - 6 * MINUTE, to: ON, values: { [CLAIMS]: value } });
  const quietHour: CanarySample = { from: ON, to: ON + HOUR, values: { [CLAIMS]: 0 } };
  const reading = (samples: CanarySample[]) => signalReading({ signal: CLAIMS, samples, onAt: ON, now: ON + HOUR, options: OPTIONS });

  const quiet = reading([sixMinutesBefore(0), quietHour]);
  assert.equal(quiet.status, "ok", quiet.detail);
  assert.equal(quiet.before, 0, "the recorded count of the hour before is a number, not `null`");
  const passed = evaluateFlag({ record: { on: true, signals: [CLAIMS], onAt: ON, verdict: "watching", decidedAt: null, readings: [], incident: null }, samples: [sixMinutesBefore(0), quietHour], now: ON + HOUR, options: OPTIONS });
  assert.equal(passed.verdict, "passed", JSON.stringify(passed.readings));

  const storm: CanarySample = { from: ON, to: ON + HOUR, values: { [CLAIMS]: OPTIONS.minRise } };
  const degraded = reading([sixMinutesBefore(0), storm]);
  assert.equal(degraded.status, "degraded", degraded.detail);
  const reverted = evaluateFlag({ record: { on: true, signals: [CLAIMS], onAt: ON, verdict: "watching", decidedAt: null, readings: [], incident: null }, samples: [sixMinutesBefore(0), storm], now: ON + HOUR, options: OPTIONS });
  assert.equal(reverted.verdict, "reverted", JSON.stringify(reverted.readings));

  const older: CanarySample = { from: ON - 4 * HOUR, to: ON - 3 * HOUR, values: { [CLAIMS]: 0 } };
  const gap = reading([older, sixMinutesBefore(0), quietHour]);
  assert.equal(gap.status, "unknown", gap.detail);
  assert.equal(gap.before, null);

  assert.equal(reading([quietHour]).status, "unknown");
  assert.equal(reading([sixMinutesBefore(null), quietHour]).status, "unknown");
});

test("board-disagrees-with-reality is a number when the audit was read", () => {
  const BOARD = MACHINERY_SIGNALS.BOARD_TRUTH;
  const base: CanaryFacts = { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: { runs: [] } as any };
  const recorded = (boardTruthOffers: number | null | undefined) =>
    machineryValues({ facts: { ...base, ...(boardTruthOffers !== undefined && { boardTruthOffers }) }, since: ON - HOUR, now: ON, memo: {} }).values[BOARD];

  assert.equal(recorded(2), 2);
  assert.equal(recorded(0), 0, "no offer made is a number, zero");
  assert.equal(recorded(null), null, "the audit was not read: unknown, never zero");
  assert.equal(recorded(undefined), null, "facts that carry no count are unknown too");

  const sixMinutesBefore = (value: number | null): CanarySample => ({ from: ON - 6 * MINUTE, to: ON, values: { [BOARD]: value } });
  const quietHour: CanarySample = { from: ON, to: ON + HOUR, values: { [BOARD]: 0 } };
  const offers: CanarySample = { from: ON, to: ON + HOUR, values: { [BOARD]: OPTIONS.minRise } };
  const reading = (samples: CanarySample[]) => signalReading({ signal: BOARD, samples, onAt: ON, now: ON + HOUR, options: OPTIONS });
  assert.equal(reading([sixMinutesBefore(0), quietHour]).status, "ok");
  assert.equal(reading([sixMinutesBefore(0), offers]).status, "degraded");
  const record = { on: true, signals: [BOARD], onAt: ON, verdict: "watching" as const, decidedAt: null, readings: [], incident: null };
  assert.equal(evaluateFlag({ record, samples: [sixMinutesBefore(0), quietHour], now: ON + HOUR, options: OPTIONS }).verdict, "passed");
  assert.equal(evaluateFlag({ record, samples: [sixMinutesBefore(0), offers], now: ON + HOUR, options: OPTIONS }).verdict, "reverted");

  const audit = { findings: [{ question: "wait-already-true", number: 5577, field: "status", detail: "", route: "" }], unread: [] };
  const quiet = { now: ON, lastMergedAt: ON - MINUTE, work: { greenPrs: 0, claimableRows: 0 }, redPrs: [], refusals: {}, drift: { behind: 0, ahead: 0, dirty: [] }, primarySince: null, copies: [] };
  const handed = (boardTruth: unknown) => {
    const seen: (number | null)[] = [];
    orgHealthTick({ ...quiet, boardTruth } as never, {
      log: () => {}, readCopies: () => null, readAutoOff: () => undefined as any, readRefusals: () => null,
      boardTruthIo: { readCanary: () => null, readPairs: () => null, writePairs: () => {} }, onBoardTruthOffers: (count) => seen.push(count),
    });
    return seen;
  };
  assert.deepEqual(handed(audit), [1], "one disagreeing row is one offer");
  assert.deepEqual(handed({ findings: [], unread: [] }), [0], "a clean board is zero offers");
  assert.deepEqual(handed(null), [null], "a board that was not read is unknown");
});
