// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the figures are literals or a pool over fakes; nothing reaches a service
/** HEY-50: the board records each stall in starting as a span, by the watchdog's own count. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { HealthFigures, RunFigures } from "../instance-health/health-figures.types.ts";
import { FillLog } from "../instance-health/fill-log.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { memoryDrain, poolFixture } from "../pool/pool-fixture.ts";
import { recordBlockers, recordPaths } from "../queue/queue-transitions.ts";
import type { Blocker } from "../ticket-source/source.ts";
import { decide } from "../watchdog.ts";
import type { Observation } from "../watchdog.types.ts";
import { SPAN_CHECKS } from "./checks.ts";
import { loadSpanRecord, spanRecordPath } from "./file.ts";
import { flushSpans, noteSpans } from "./note.ts";
import { emptySpanRecord, observe } from "./record.ts";
import type { FiguresAt } from "./stalls.types.ts";
import type { SpanRecord } from "./record.types.ts";
import { stallNow } from "./stalls.ts";

const MIN = 60_000;
const NINE = Date.parse("2026-12-15T09:00:00Z");
const CHECK = SPAN_CHECKS.find(({ check }) => check === "A11-364#1")!;

/** Run figures of a board with one startable run and 4 free slots, with whatever `over` changes. */
const runs = (over: Partial<RunFigures> = {}): RunFigures => ({ sinceLastStartMs: 0, startable: 1, freeSlots: 4, starting: 0, oldestStartingMs: null, holding: null, startableForMs: 0, queued: 1, ...over });

/** The record of a board read every 30 s from `from` to `to`, whose figures at each reading `figuresAt` says. */
function record(to: number, figuresAt: FiguresAt): SpanRecord {
  let held = emptySpanRecord(NINE);
  for (let at = NINE; at <= to; at += MIN / 2) held = observe(held, { at, holding: stallNow({ at, runs: () => figuresAt(at) }), keepFromMs: CHECK.keepFromMs });
  return held;
}

/** Figures of a queue whose last run started at `lastStart` and whose runs became startable at `startable`, read at `at`. */
const figuresAt = (at: number, lastStart: number, startable: number): RunFigures => runs({ sinceLastStartMs: at - lastStart, startableForMs: at - startable });

test("HEY-50: a stall of 12 minutes, ended by a start at 09:12, is one span of 12 minutes beginning at 09:00", () => {
  const held = record(NINE + 12 * MIN, (at) => (at < NINE + 12 * MIN ? figuresAt(at, NINE, NINE - 20 * MIN) : runs({ startable: 0, sinceLastStartMs: 0, startableForMs: null })));
  assert.deepEqual(held.spans.map(({ since, until }) => [since, until - since]), [[NINE, 12 * MIN]]);
  assert.deepEqual(held.open, {});
});

test("HEY-50: a start that leaves another run startable ends the span, so two stalls of 6 minutes are two spans, not one of 12", () => {
  const second = NINE + 6 * MIN;
  const held = record(NINE + 12 * MIN + MIN / 2, (at) => figuresAt(at, at < second ? NINE : second, NINE - MIN));
  assert.equal(held.spans.length, 1);
  assert.deepEqual(held.spans.map(({ since, until }) => [since, until - since]), [[NINE, 6 * MIN]]);
  assert.equal(Object.values(held.open)[0]?.since, second, "the second stall carries on as its own span, from its own start");
});

test("HEY-50: a stall's span has the same id at every pass, whichever pass reads it", () => {
  const ids = [0, 30_000, 5 * MIN].map((later) => stallNow({ at: NINE + later, runs: () => figuresAt(NINE + later, NINE, NINE - MIN) })[0]!.id);
  assert.equal(new Set(ids).size, 1);
  assert.equal(ids[0], `stall from ${new Date(NINE).toISOString()}`);
});

test("HEY-50: the label gives the figures, and says run and slot in the singular", () => {
  assert.equal(stallNow({ at: NINE, runs: () => runs({ startable: 1, freeSlots: 1, sinceLastStartMs: MIN }) })[0]!.label, "1 queued run could start, 1 slot free");
  assert.equal(stallNow({ at: NINE, runs: () => runs({ startable: 2, freeSlots: 9, sinceLastStartMs: MIN }) })[0]!.label, "2 queued runs could start, 9 slots free");
});

test("HEY-50: nothing startable, or no slot free, opens no span", () => {
  assert.deepEqual(stallNow({ at: NINE, runs: () => runs({ startable: 0, sinceLastStartMs: 20 * MIN }) }), []);
  assert.deepEqual(stallNow({ at: NINE, runs: () => runs({ freeSlots: 0, sinceLastStartMs: 20 * MIN }) }), []);
});

test("HEY-50: a board that has never started a run, with startable runs, counts from when they became startable", () => {
  const [span] = stallNow({ at: NINE, runs: () => runs({ sinceLastStartMs: null, startableForMs: 4 * MIN }) });
  assert.equal(span?.since, NINE - 4 * MIN);
});

test("HEY-50: a board that holds starts on purpose (an update draining) opens no span, though a run is queued", async () => {
  const drain = memoryDrain();
  const made = poolFixture({ keys: ["NBF-1"], drain, now: () => 100 });
  drain.current = { kind: "draining", record: { target: "v0.280.0", since: new Date(0).toISOString(), deadline: new Date(1e12).toISOString(), stopped: [] } };
  await made.pool.tick();
  assert.equal(made.pool.figures().runs.queued, 1);
  assert.deepEqual(stallNow({ at: 20 * MIN, runs: () => made.pool.figures().runs }), []);
});

test("HEY-50: a queued run waiting on a blocker that has not finished opens no span, however long it waits", () => {
  let clock = 1_000;
  const made = poolFixture({ keys: ["NBF-1"], max: 3, now: () => clock });
  const blocker: Blocker = { key: "NBF-0", state: "started", status: "In Progress", pulls: {} };
  const blockers = new Map([["NBF-1", [blocker]]]);
  const noPaths = new Map([["NBF-1", []]]);
  const blocked = recordBlockers(made.store.get(), blockers, clock);
  made.store.set(recordPaths(blocked, noPaths));
  clock = 30 * MIN;
  const figures = made.pool.figures().runs;
  assert.deepEqual([figures.queued, figures.startable, figures.freeSlots], [1, 0, 3]);
  assert.deepEqual(stallNow({ at: clock, runs: () => figures }), []);
});

test("HEY-50: the board and the watchdog agree: 1 startable run, 9 free slots and no start for 10 min 30 s is a restart for no-start, and a span of 10 min 30 s over the same period", () => {
  const stall = 10 * MIN + 30_000;
  const runsOf = runs({ startable: 1, freeSlots: 9, sinceLastStartMs: stall, startableForMs: stall });
  const health: HealthFigures = {
    at: NINE, uptimeMs: 60 * MIN, loop: { lastMinute: { p50Ms: 1, p99Ms: 5 }, lastHour: { p50Ms: 1, p99Ms: 9 } }, syncHolds: { lastHour: 0, holdMs: 100 },
    calls: { linear: { calls: 0, failures: 0, failuresPer100: 0 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } },
    outsideCalls: { calls: 0, failures: 0, failuresPer100: 0 }, runs: runsOf, fill: { sinceLastCompletedMs: 4_000, lastEarlyReturn: null, held: [] },
  };
  const watched: Observation = { probe: { kind: "answered", health: { boardSnapshotAgeMs: 0, figures: health } }, probedAt: NINE, now: NINE, unansweredSince: null, activeForMs: 60 * MIN };
  const verdict = decide(watched);
  assert.equal(verdict.act === "restart" ? verdict.reason : null, "no-start");
  const [span] = stallNow({ at: NINE, runs: () => runsOf });
  assert.equal(NINE - span!.since!, stall);
  const quiet = decide({ ...watched, probe: { kind: "answered", health: { boardSnapshotAgeMs: 0, figures: { ...health, runs: { ...runsOf, startableForMs: 30_000 } } } } });
  assert.equal(quiet.act, "none");
  assert.equal(NINE - stallNow({ at: NINE, runs: () => ({ ...runsOf, startableForMs: 30_000 }) })[0]!.since!, 30_000, "a run startable for 30 s is a stall of 30 s on both sides: the watchdog leaves it, and the record does not keep it");
});

test("HEY-50: the pass reads the figures at its own time: a pool whose clock is ahead of the pass opens the span at the stall's own start", async () => {
  const made = poolFixture({ keys: ["NBF-1"], max: 3, now: () => NINE });
  const read = recordPaths(recordBlockers(made.store.get(), new Map([["NBF-1", []]]), NINE), new Map([["NBF-1", []]]));
  const stateDirectory = made.settings.stateDir;
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const context = { settings: made.settings, store: { get: () => read, set: () => {} }, deps: { load: () => ({ load: 1, cores: 14 }) }, fillState: new FillLog(), now: () => NINE + 3 * 60 * MIN, reviewerOn: false } as unknown as PoolContext;
  context.fillState.startable(1, NINE);
  noteSpans(context, { queue: read, at: NINE }, [CHECK]);
  noteSpans(context, { queue: read, at: NINE + 12 * MIN }, [CHECK]);
  await flushSpans(context);
  const held = await loadSpanRecord(spanRecordPath(stateDirectory, CHECK.file));
  assert.deepEqual(Object.values(held?.open ?? {}).map(({ since, id }) => [since, id]), [[NINE, `stall from ${new Date(NINE).toISOString()}`]]);
});
