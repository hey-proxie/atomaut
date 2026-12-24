/**
 * The tapped arguments must survive a JSON round trip: a Map or a Date added to decide's arguments fails here, not in a 48-hour shadow window.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { SHADOW_READS_DIR, SHADOW_WINDOW_MARKER, parseShadowRecord, tapShadowReads } from "../readings/shadow-reads.ts";

const FIRST_TICK = 1_790_000_000_000;

/** A tick shaped like the gate's: plain arrays and objects, one open draft PR and one Ready row. */
const FIXTURE_ARGS = () => ({
  primaryDrift: null,
  prs: [{ number: 7, isDraft: true, headRefOid: "abc12345deadbeefcafe000011112222",
    statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }],
    author: { login: "worker-judge" }, comments: [{ body: "a comment" }], labels: [{ name: "lane:any" }] }],
  readyRows: [{ number: 9001, title: "a ready row", labels: [] }],
  promotableRows: [], chairmanBlocked: [], prFiles: [], drain: false,
});

/**
 * Checks that the arguments survive a JSON round trip and that decide answers the same for the copy.
 * The clock is pinned so that only the round trip can differ between the two calls.
 * @param args the tick's arguments, as decide is handed them
 */
const survives = (args: unknown) => atPinnedClock(() => {
  const clone = JSON.parse(JSON.stringify(args));
  assert.deepEqual(clone, args, "the structure survives the round trip");
  assert.deepEqual(decide(clone as Parameters<typeof decide>[0]), decide(args as Parameters<typeof decide>[0]), "and so does what `decide` says about it");
});

function atPinnedClock<T>(body: () => T): T {
  const restore = pinClock();
  try {
    return body();
  } finally {
    restore();
  }
}

function pinClock(): () => void {
  const now = Date.now;
  Date.now = () => FIRST_TICK;
  return () => { Date.now = now; };
}

test("the JSON round trip of `args` leaves `decide`'s answer unchanged on a fixture tick -- and that check can fail (positive control)", () => {
  const args = FIXTURE_ARGS();
  const before = JSON.stringify(args);
  survives(args);
  assert.equal(JSON.stringify(args), before, "and `decide` did not mutate its arguments, which the tap records AFTER the call");
  assert.ok(decide(args as Parameters<typeof decide>[0]).length > 0, "the fixture makes `decide` say something, so equal-and-empty is not the whole test");

  const withMap = { ...FIXTURE_ARGS(), prFiles: new Map([[7, ["a.ts"]]]) as unknown as never[] };
  assert.throws(() => survives(withMap), "a Map in `args` FAILS the round-trip check");
  const withDate = { ...FIXTURE_ARGS(), when: new Date(FIRST_TICK) };
  assert.throws(() => survives(withDate), "and so does a Date");
});

const CLOSED_AN_HOUR_AGO = FIRST_TICK - 3_600_000;

/** A tick in which row 2900, held by `worker-2900`, has its last blocker (#2846) closed an hour ago: a `blocker-cleared` order, staged by `closings`. Its closings map decides the order, so a revived empty map gives a different answer. */
const CLEARING_ARGS = () => ({
  ...FIXTURE_ARGS(),
  openRows: [{ number: 2900, labels: [{ name: "in-progress" }, { name: "session:worker-2900" }], blockedBy: { nodes: [{ number: 2846, state: "CLOSED" }] } }],
  closings: new Map([[2846, CLOSED_AN_HOUR_AGO]]),
});

const decideAt = (args: unknown) => atPinnedClock(() => decide(args as Parameters<typeof decide>[0]));
const blockerCleared = (orders: { cause: string }[]) => orders.filter((order) => order.cause === "blocker-cleared");

/** Write `args` with the real tap into a scratch open window and read the file back the way the runner does. */
function viaTheTap(args: unknown): { args: { closings?: Map<number, number> }; text: string; diagnostic?: string } {
  const dir = mkdtempSync(join(tmpdir(), "shadow-reads-rt-"));
  try {
    writeFileSync(join(dir, SHADOW_WINDOW_MARKER), "");
    return readBackTapped(dir, args);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function readBackTapped(dir: string, args: unknown): { args: { closings?: Map<number, number> }; text: string; diagnostic?: string } {
  const result = tapShadowReads({ args, orders: [], tick: FIRST_TICK, stateDir: dir, log: () => undefined });
  const text = readFileSync(join(dir, SHADOW_READS_DIR, `${FIRST_TICK}.json`), "utf8");
  return { args: parseShadowRecord(text).args, text, diagnostic: result.diagnostic };
}

test("`decide` over the REVIVED arguments returns the same orders as over the original, with a blocker clearing (#2858)", () => {
  const original = CLEARING_ARGS();
  const expected = decideAt(original);
  assert.equal(blockerCleared(expected).length, 1, "the fixture makes a `blocker-cleared` order, so a revived-empty map has something to drop");
  const { args, diagnostic } = viaTheTap(original);
  assert.equal(diagnostic, undefined);
  assert.ok(args.closings instanceof Map && args.closings.get(2846) === CLOSED_AN_HOUR_AGO);
  assert.deepEqual(decideAt(args), expected, "the same orders, in the same order");
});

test("POSITIVE CONTROLS: a bare JSON.stringify of that fixture FAILS the equality, and so does a Map revived EMPTY", () => {
  const original = CLEARING_ARGS();
  const expected = decideAt(original);
  const bare = JSON.parse(JSON.stringify(original));
  assert.throws(() => decideAt(bare), /closings\.get is not a function/, "a Map written as {} makes `decide` throw, which is what #2846 measured on the live tick");
  const emptied = { ...original, closings: new Map<number, number>() };
  assert.notDeepEqual(decideAt(emptied), expected, "the TYPE alone is not enough: the order is computed FROM the map's content, so the check can fail on the shape that mattered");
});
