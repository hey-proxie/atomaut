import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { newLegacySweepState } from "./legacy-temporary.ts";
import { SET_ASIDE_PER_PASS, SWEEP_GRACE_MS, sweepRunTemporary } from "./run-isolation.ts";
import { BATCH_ENTRIES, PRESSURE_WAIT_MS, REMOVING_PREFIX, REST_MS } from "./set-aside-emptier.ts";
import type { EmptierContextOptions, EmptierSeams, EmptierStep, FakeSeamsOptions } from "./set-aside-emptier.types.ts";

const T0 = Date.UTC(2026, 11, 28, 0, 0, 0);
const HOUR_MS = 60 * 60_000;

/** The pauses of a loop over two batches on a clock by which each batch takes `batchMs`. */
async function restsAfter(batchMs: number): Promise<number[]> {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, BATCH_ENTRIES);
  let clock = 0;
  const seams = fakeSeams({ now: () => (clock += batchMs) });
  await sweepAndEmpty(contextOver(base), seams);
  return seams.pauses;
}

/** Sweep `base` with `seams` to the end of its loop, and answer the lines about `locked`, with the folder's mode put back. */
async function removalFailures(base: string, locked: string, seams: EmptierSeams): Promise<string[]> {
  try {
    return await linesDuring("could not be removed", () => sweepAndEmpty(contextOver(base), seams));
  } finally {
    chmodSync(join(base, locked), 0o700);
  }
}

/** A pool context over `base` whose queue holds the finished runs `endedKeys`, on the clock `now`, with herdr listing `listed`. */
function contextOver(base: string, { endedKeys = [], listed = [], now = () => T0 }: EmptierContextOptions = {}): PoolContext {
  const entries = endedKeys.map((key) => ({ ticket: { key }, phase: "finished" }) as Entry);
  const workspaces = listed.map((label) => ({ label, workspace_id: `w-${label}`, agent_status: "idle" }));
  return { runTmpBase: base, now, store: { get: () => ({ entries }) }, herdrCall: async () => JSON.stringify({ result: { workspaces } }), settings: { herdrSession: "tickets" }, deps: {}, legacySweep: newLegacySweepState() } as unknown as PoolContext;
}

/** Seams whose first pause holds the loop until `release`. */
function heldSeams() {
  const gate: PromiseWithResolvers<void> = Promise.withResolvers();
  return { ...fakeSeams({ onPause: () => gate.promise }), release: () => gate.resolve() };
}

/** Seams that never wait: each pause is kept in `pauses` and runs `onPause`, and `pressure` and `now` answer the reads. */
function fakeSeams({ onPause = () => {}, pressure = async () => null, now = () => 0 }: FakeSeamsOptions = {}) {
  const pauses: number[] = [];
  const pause = async (ms: number) => { pauses.push(ms); await onPause(ms); };
  return { pauses, pause, pressure, now };
}

/** A folder `name` under `base` holding `files` files, last modified three graces before T0. */
function folder(base: string, name: string, files = 0): string {
  const path = join(base, name);
  mkdirSync(path);
  for (let at = 0; at < files; at++) writeFileSync(join(path, `f${at}`), "");
  utimesSync(path, new Date(T0 - 3 * SWEEP_GRACE_MS), new Date(T0 - 3 * SWEEP_GRACE_MS));
  return path;
}

const newBase = (): string => temporaryDirectory("set-aside-emptier-");

/** The files left in the folders of `base`. */
const filesLeft = (base: string): number => readdirSync(base).reduce((sum, name) => sum + readdirSync(join(base, name)).length, 0);

async function sweepAndEmpty(context: PoolContext, seams: EmptierSeams): Promise<void> {
  await sweepRunTemporary(context, seams);
  await context.legacySweep.emptier?.running;
}

/** A `/proc/pressure/io` whose full avg10 is `full`. */
const pressureOf = (full: number): string => `some avg10=50.00 avg60=1.00 avg300=0.00 total=1\nfull avg10=${full.toFixed(2)} avg60=1.00 avg300=0.00 total=1\n`;

/** The lines of standard error written while `act` runs that hold `part`. */
async function linesDuring(part: string, act: EmptierStep): Promise<string[]> {
  const written: string[] = [];
  await captureInto(written, act);
  return written.filter((line) => line.includes(part));
}

/** Run `act` with every write to standard error kept in `written`. */
async function captureInto(written: string[], act: EmptierStep): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
    await act();
  } finally {
    process.stderr.write = write;
  }
}

test("HEY-513: the pass returns while an ended folder still has entries, and the loop it started removes all of them", async () => {
  const base = newBase();
  folder(base, "run-t-A-1", 1_100);
  const context = contextOver(base, { endedKeys: ["A-1"] });
  const seams = heldSeams();
  await sweepRunTemporary(context, seams);
  assert.ok(filesLeft(base) > 0, "the pass did not wait for the removal");
  seams.release();
  await context.legacySweep.emptier?.running;
  assert.deepEqual(readdirSync(base), []);
});

test("HEY-513: with a set-aside folder too large for one batch, an ended reviewer's folder is set aside in the same pass and a listed one is touched", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 3 * BATCH_ENTRIES);
  const ended = folder(base, "run-t-reviewer-ended", 1);
  const listed = folder(base, "run-t-reviewer-listed");
  const context = contextOver(base, { listed: ["reviewer-listed"] });
  const seams = heldSeams();
  await sweepRunTemporary(context, seams);
  assert.equal(existsSync(ended), false);
  assert.equal(statSync(listed).mtimeMs, T0);
  seams.release();
  await context.legacySweep.emptier?.running;
});

test("HEY-513: a pass sets aside at most SET_ASIDE_PER_PASS folders, young ones not counted, and the next pass takes the next", async () => {
  const base = newBase();
  for (let at = 0; at < 2 * SET_ASIDE_PER_PASS + 1; at++) folder(base, `run-t-old-${at}`, 1);
  const young = join(base, "run-t-a-young");
  mkdirSync(young);
  utimesSync(young, new Date(T0), new Date(T0));
  const context = contextOver(base);
  const standing = () => readdirSync(base).filter((name) => !name.startsWith(REMOVING_PREFIX)).length;
  await sweepRunTemporary(context, fakeSeams());
  assert.equal(standing(), SET_ASIDE_PER_PASS + 2);
  await context.legacySweep.emptier?.running;
  await sweepRunTemporary(context, fakeSeams());
  assert.equal(standing(), 2);
  await context.legacySweep.emptier?.running;
});

test("HEY-513: a pass during a loop starts no second loop", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 3 * BATCH_ENTRIES);
  const context = contextOver(base);
  const seams = heldSeams();
  await sweepRunTemporary(context, seams);
  const running = context.legacySweep.emptier?.running;
  await sweepRunTemporary(context, seams);
  assert.equal(context.legacySweep.emptier?.running, running);
  seams.release();
  await running;
  assert.equal(context.legacySweep.emptier?.running, undefined, "a loop that ended lets the next pass start one");
});

test("HEY-513: no further batch is removed while the pressure is at the mark, and removal goes on once it falls", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 2 * BATCH_ENTRIES);
  const readings = [pressureOf(10), pressureOf(30), pressureOf(9.99)];
  const leftAtPause: number[] = [];
  const seams = fakeSeams({ onPause: () => { leftAtPause.push(filesLeft(base)); }, pressure: async () => readings.shift() ?? null });
  await sweepAndEmpty(contextOver(base), seams);
  assert.deepEqual(seams.pauses.slice(0, 3), [REST_MS, PRESSURE_WAIT_MS, PRESSURE_WAIT_MS]);
  assert.deepEqual(leftAtPause.slice(0, 3), [BATCH_ENTRIES, BATCH_ENTRIES, BATCH_ENTRIES]);
  assert.deepEqual(readdirSync(base), []);
});

test("HEY-513: a pressure that cannot be read does not stop the removal", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 2 * BATCH_ENTRIES);
  const seams = fakeSeams();
  await sweepAndEmpty(contextOver(base), seams);
  assert.deepEqual([readdirSync(base), seams.pauses.includes(PRESSURE_WAIT_MS)], [[], false]);
});

test("HEY-513: the rest is a second after a fast batch and four times the batch after a slow one", async () => {
  assert.deepEqual(await restsAfter(10), [REST_MS]);
  assert.deepEqual(await restsAfter(600), [2_400]);
});

const namesIn = (base: string): string[] => readdirSync(base).toSorted(compareCodeUnits);

test("HEY-513: set-aside folders go oldest first by the time in their names, and one that cannot be removed is said and those after it still go", async () => {
  const base = newBase();
  const [oldest, locked, newest] = [`${REMOVING_PREFIX}900-run-t-z`, `${REMOVING_PREFIX}9000-run-t-locked`, `${REMOVING_PREFIX}10000-run-t-a`];
  folder(base, newest, BATCH_ENTRIES);
  folder(base, oldest, BATCH_ENTRIES);
  chmodSync(folder(base, locked, 1), 0o500);
  const standing: string[][] = [];
  const seams = fakeSeams({ onPause: () => { standing.push(namesIn(base)); } });
  const said = await removalFailures(base, locked, seams);
  assert.equal(said.length, 1);
  assert.ok(said[0]?.includes(join(base, locked)), said[0]);
  assert.ok(standing[0]?.includes(newest), "the newest is not reached in the first batch");
  assert.deepEqual(namesIn(base), [locked]);
});

test("HEY-513: a set-aside link is removed as itself and what it points at is left", async () => {
  const base = newBase();
  const outside = newBase();
  writeFileSync(join(outside, "kept"), "");
  symlinkSync(outside, join(base, `${REMOVING_PREFIX}1-run-t-A-1`));
  await sweepAndEmpty(contextOver(base), fakeSeams());
  assert.deepEqual([readdirSync(base), readdirSync(outside)], [[], ["kept"]]);
});

test("HEY-513: a stopping board starts no further batch, and a new pool finishes the folder that is left", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 3 * BATCH_ENTRIES);
  await takingStopBack(() => sweepAndEmpty(contextOver(base), fakeSeams({ onPause: () => markBoardStopping() })));
  assert.equal(filesLeft(base), 2 * BATCH_ENTRIES);
  await sweepAndEmpty(contextOver(base), fakeSeams());
  assert.deepEqual(readdirSync(base), []);
});

test("HEY-513: a board that stops while the pressure is at the mark stops waiting for it", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 2 * BATCH_ENTRIES);
  const seams = fakeSeams({ onPause: (ms) => { if (ms === PRESSURE_WAIT_MS) markBoardStopping(); }, pressure: async () => pressureOf(50) });
  await takingStopBack(() => sweepAndEmpty(contextOver(base), seams));
  assert.deepEqual([seams.pauses, filesLeft(base)], [[REST_MS, PRESSURE_WAIT_MS], BATCH_ENTRIES]);
});

test("HEY-513: what is left is said once an hour, with the entries removed, since when and the folders left", async () => {
  const base = newBase();
  let clock = T0;
  const context = contextOver(base, { now: () => clock });
  await sweepAndEmpty(context, fakeSeams());
  clock = T0 + 5_000;
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, 6 * BATCH_ENTRIES);
  const steps = [0, HOUR_MS - 1, 1];
  const seams = fakeSeams({ onPause: () => { clock += steps.shift() ?? 0; } });
  const said = await linesDuring("left to empty", () => sweepAndEmpty(context, seams));
  assert.deepEqual(said.map((line) => line.slice(line.indexOf("the clean-up of"))), [
    `the clean-up of ${base} has removed ${BATCH_ENTRIES} entries since ${new Date(T0).toISOString()}; 1 ended folders are left to empty level=info\n`,
    `the clean-up of ${base} has removed ${3 * BATCH_ENTRIES} entries since ${new Date(T0 + 5_000).toISOString()}; 1 ended folders are left to empty level=info\n`,
  ]);
});

test("HEY-513: a loop that one batch is enough for says nothing", async () => {
  const base = newBase();
  folder(base, `${REMOVING_PREFIX}1-run-t-A-1`, BATCH_ENTRIES / 2);
  assert.deepEqual(await linesDuring("left to empty", () => sweepAndEmpty(contextOver(base), fakeSeams())), []);
});
