/**
 * This file imports only `shadow-reads.ts`, because importing `decide` reaches `work-gate.ts`, which charges the token-less acceptance job a token it would refuse.
 * The round trip of `args` through `decide` is in `shadow-reads-round-trip.test.ts`.
 * The test that puts a file where the records directory goes uses a file, because mkdir fails for any user where a chmod does not bind for root.
 * The directory named like the oldest record makes `unlink` fail (EISDIR) for any user, root included.
 */
import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEEP_TICKS, SHADOW_READS_DIR, SHADOW_WINDOW_MARKER, encodeShadowValue, parseShadowRecord, pruneShadowReads, reviveShadowValue, tapShadowReads }
  from "../../readings/shadow-reads.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { SessionOrder } from "./shadow-reads.types.ts";

const FIRST_TICK = 1_790_000_000_000;
const TWO_MINUTES = 120_000;

const recordsIn = (directory: string) => readdirSync(join(directory, SHADOW_READS_DIR)).toSorted(compareCodeUnits);
const quiet = () => undefined;

/** A tick shaped like the gate's: plain arrays and objects, one open draft PR and one Ready row. */
const FIXTURE_ARGS = () => ({
  primaryDrift: null,
  prs: [{ number: 7, isDraft: true, headRefOid: "abc12345deadbeefcafe000011112222",
    statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }],
    author: { login: "worker-judge" }, comments: [{ body: "a comment" }], labels: [{ name: "lane:any" }] }],
  readyRows: [{ number: 9001, title: "a ready row", labels: [] }],
  promotableRows: [], chairmanBlocked: [], prFiles: [], drain: false,
});

function assertMarkerGatesWrites(closed: string, open: string) {
  const result = tapShadowReads({ args: FIXTURE_ARGS(), orders: [], tick: FIRST_TICK, stateDir: closed, log: quiet });
  assert.deepEqual(result, { recorded: false });
  assert.deepEqual(readdirSync(closed), [], "nothing at all was created, the directory included");
  const written = tapShadowReads({ args: FIXTURE_ARGS(), orders: [], tick: FIRST_TICK, stateDir: open, log: quiet });
  assert.equal(written.recorded, true);
  assert.deepEqual(recordsIn(open), [`${FIRST_TICK}.json`]);
}

function assertFirstCallWritesRecord(directory: string, arguments_: ReturnType<typeof FIXTURE_ARGS>, orders: SessionOrder[]) {
  tapShadowReads({ args: arguments_, orders, tick: FIRST_TICK, stateDir: directory, log: quiet });
  const firstFile = join(directory, SHADOW_READS_DIR, `${FIRST_TICK}.json`);
  const firstBytes = readFileSync(firstFile, "utf8");
  assert.deepEqual(JSON.parse(firstBytes), { tick: FIRST_TICK, args: arguments_, orders });
}

function assertSecondCallAddsRecord(directory: string, arguments_: ReturnType<typeof FIXTURE_ARGS>) {
  const firstFile = join(directory, SHADOW_READS_DIR, `${FIRST_TICK}.json`);
  const firstBytes = readFileSync(firstFile, "utf8");
  const second = FIRST_TICK + TWO_MINUTES;
  tapShadowReads({ args: arguments_, orders: [], tick: second, stateDir: directory, log: quiet });
  assert.deepEqual(recordsIn(directory), [`${FIRST_TICK}.json`, `${second}.json`]);
  assert.equal(readFileSync(firstFile, "utf8"), firstBytes, "the first record is byte-identical after the second call");
  const secondBytes = readFileSync(join(directory, SHADOW_READS_DIR, `${second}.json`), "utf8");
  assert.deepEqual(JSON.parse(secondBytes).orders, []);
}

function assertBoundedAtKeepTicks(directory: string) {
  const ticks = Array.from({ length: KEEP_TICKS + 1 }, (_, i) => FIRST_TICK + i * TWO_MINUTES);
  for (const tick of ticks.slice(0, KEEP_TICKS)) tapShadowReads({ args: {}, orders: [], tick, stateDir: directory, log: quiet });
  assert.equal(recordsIn(directory).length, KEEP_TICKS, "thirty calls keep all thirty -- the bound has not fired early");
  tapShadowReads({ args: {}, orders: [], tick: ticks[KEEP_TICKS], stateDir: directory, log: quiet });
  const names = recordsIn(directory);
  assert.equal(names.length, KEEP_TICKS);
  assert.ok(!names.includes(`${ticks[0]}.json`), "the oldest went");
  assert.ok(names.includes(`${ticks[1]}.json`) && names.includes(`${ticks[KEEP_TICKS]}.json`), "the second-oldest and the newest stayed");
  assert.deepEqual(names.filter((name) => name.endsWith(".tmp")), [], "no temp name survives a successful write");
}

function assertPrunerRemovesOnlyOldest(directory: string) {
  const ticks = [999_999_999, ...Array.from({ length: KEEP_TICKS }, (_, i) => 1_000_000_000 + i)];
  for (const tick of ticks) writeFileSync(join(directory, `${tick}.json`), "{}");
  const { removed, diagnostics } = pruneShadowReads(directory);
  assert.deepEqual(removed, ["999999999.json"]);
  assert.deepEqual(diagnostics, []);
  assert.equal(readdirSync(directory).length, KEEP_TICKS);
}

function assertTemporaryDebrisSwept(directory: string) {
  writeFileSync(join(directory, ".123.json.tmp"), "half");
  writeFileSync(join(directory, "README"), "not ours");
  writeFileSync(join(directory, "456.json"), "{}");
  const { removed } = pruneShadowReads(directory);
  assert.deepEqual(removed, [".123.json.tmp"]);
  assert.deepEqual(readdirSync(directory).toSorted(compareCodeUnits), ["456.json", "README"]);
}

function assertUnwritableRecordDiagnosed(directory: string) {
  writeFileSync(join(directory, SHADOW_READS_DIR), "in the way");
  const lines: string[] = [];
  const result = tapShadowReads({ args: FIXTURE_ARGS(), orders: [], tick: FIRST_TICK, stateDir: directory, log: (line) => { lines.push(line); } });
  assert.equal(result.recorded, false);
  assert.match(result.diagnostic ?? "", /could not record tick 1790000000000/);
  assert.match(result.diagnostic ?? "", /EEXIST|ENOTDIR/, "it names the cause, not just the failure");
  assert.equal(lines.length, 1, "and it said so once on the log");
  assert.match(lines[0], /^shadow-reads: .*EEXIST|ENOTDIR/);
}

function assertFailedPruneReported(directory: string) {
  mkdirSync(join(directory, SHADOW_READS_DIR, "1.json"), { recursive: true });
  const lines: string[] = [];
  const result = tapShadowReads({ args: FIXTURE_ARGS(), orders: [], tick: FIRST_TICK, stateDir: directory, keep: 1, log: (line) => { lines.push(line); } });
  assert.equal(result.recorded, true, "the record is on disk, so the tap succeeded");
  assert.equal(result.path, join(directory, SHADOW_READS_DIR, `${FIRST_TICK}.json`));
  assert.match(result.diagnostic ?? "", /could not remove .*1\.json/, "the pruning failure reaches the caller, not only stderr");
  assert.match(result.diagnostic ?? "", /EISDIR|EPERM/, "and names its cause");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^shadow-reads: could not remove .*1\.json/);
  assert.ok(existsSync(join(directory, SHADOW_READS_DIR, `${FIRST_TICK}.json`)), "the newest record stayed");
}

function assertCircularArgumentsDiagnosed(directory: string) {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  const result = tapShadowReads({ args: circular, orders: [], tick: FIRST_TICK, stateDir: directory, log: quiet });
  assert.equal(result.recorded, false);
  assert.match(result.diagnostic ?? "", /circular/i);
  assert.equal(existsSync(join(directory, SHADOW_READS_DIR, `${FIRST_TICK}.json`)), false, "and no record was left behind");
  assert.deepEqual(readdirSync(join(directory, SHADOW_READS_DIR)).filter((name) => name.endsWith(".json")), []);
}

function assertUnwritableStateDirectoryRefused(directory: string, context: TestContext) {
  mkdirSync(join(directory, SHADOW_READS_DIR));
  chmodSync(join(directory, SHADOW_READS_DIR), 0o500);
  if (process.getuid?.() === 0) return context.skip("running as root: mode bits do not bind, the file-in-the-way test above covers the failure");
  const result = tapShadowReads({ args: {}, orders: [], tick: FIRST_TICK, stateDir: directory, log: quiet });
  assert.equal(result.recorded, false);
  assert.match(result.diagnostic ?? "", /EACCES/);
}

test("marker ABSENT: a tap writes nothing and creates no directory -- and the same call with the marker present writes (the control)", () => {
  const closed = closedStateDirectory();
  const open = openStateDirectory();
  try {
    assertMarkerGatesWrites(closed, open);
  } finally {
    rmSync(closed, { recursive: true, force: true });
    rmSync(open, { recursive: true, force: true });
  }
});

test("marker present: one call writes one `<tick>.json` carrying `args` and `orders`, and a second writes a second and rewrites neither", () => {
  const directory = openStateDirectory();
  const arguments_ = FIXTURE_ARGS();
  const orders = [{ cause: "ready-row-unclaimed", session: "worker-4" }];
  try {
    assertFirstCallWritesRecord(directory, arguments_, orders);
    assertSecondCallAddsRecord(directory, arguments_);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("bounded: the thirty-first call leaves 30 files and removes the OLDEST; no `.tmp` name survives", () => {
  const directory = openStateDirectory();
  try {
    assertBoundedAtKeepTicks(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the pruner, given 31 files, removes exactly one -- the oldest, by NUMBER and not by name (positive control)", () => {
  const directory = closedStateDirectory();
  try {
    assertPrunerRemovesOnlyOldest(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the pruner sweeps temp debris an interrupted write left, and leaves files that are not ticks alone", () => {
  const directory = closedStateDirectory();
  try {
    assertTemporaryDebrisSwept(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a write that cannot happen returns a diagnostic naming the cause, writes it to the log, and does not throw", () => {
  const directory = openStateDirectory();
  try {
    assertUnwritableRecordDiagnosed(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a record written but a prune that fails: recorded true, the path, AND the diagnostic returned, and the log line (not stderr alone)", () => {
  const directory = openStateDirectory();
  try {
    assertFailedPruneReported(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an `args` that cannot be serialised is a diagnostic too, not a thrown error out of the tick", () => {
  const directory = openStateDirectory();
  try {
    assertCircularArgumentsDiagnosed(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an unwritable state directory is a diagnostic as well (skipped honestly when the process may write anyway)", (context) => {
  const directory = openStateDirectory();
  try {
    assertUnwritableStateDirectoryRefused(directory, context);
  } finally {
    chmodSync(join(directory, SHADOW_READS_DIR), 0o700);
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * Write `args` through the real tap into a fresh open window, and read the file back the way the runner does.
 * @param arguments_ the tick's arguments to write
 * @param lines the log lines the tap writes, collected here
 */
function tapAndRead(arguments_: unknown, lines: string[] = []) {
  const directory = openStateDirectory();
  try {
    return tapIntoStateDirectory(directory, arguments_, lines);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
function tapIntoStateDirectory(directory: string, arguments_: unknown, lines: string[]) {
  const result = tapShadowReads({ args: arguments_, orders: [], tick: FIRST_TICK, stateDir: directory, log: (line) => { lines.push(line); } });
  const file = join(directory, SHADOW_READS_DIR, `${FIRST_TICK}.json`);
  return { result, text: existsSync(file) ? readFileSync(file, "utf8") : null };
}
/** A fresh state directory with the marker that opens the window. */
function openStateDirectory(): string {
  const directory = closedStateDirectory();
  writeFileSync(join(directory, SHADOW_WINDOW_MARKER), "");
  return directory;
}
/** A fresh state directory without the marker that opens the window. */
function closedStateDirectory(): string {
  return mkdtempSync(join(tmpdir(), "shadow-reads-"));
}

/** One of each type, a numeric key and a value, a Map inside an array, and a Set holding a Map -- the shapes `decide`'s arguments could grow. */
const TYPED_ARGS = () => ({
  closings: new Map([[2846, 1_790_000_000_000], [2849, 5]]),
  seen: new Set(["a", 2, null]),
  when: new Date("2026-10-01T09:46:00.000Z"),
  nested: [new Map([["inner", new Map([[1, new Set([3])]])]]), { plain: [1, "two", false, null] }],
  prs: [{ number: 7, labels: [{ name: "lane:any" }] }],
});

test("a Map (numeric key and value), a Set, a Date and a Map inside an array come back EQUAL by type and content", () => {
  const arguments_ = TYPED_ARGS();
  const { result, text } = tapAndRead(arguments_);
  assert.equal(result.recorded, true);
  assert.equal(result.diagnostic, undefined, "nothing here is a type the tap cannot encode");
  assert.ok(text !== null, "the tick was written to a file to read back");
  const back = parseShadowRecord(text).args;
  assert.deepEqual(back, arguments_, "equal by type and content (`deepEqual` is strict about a Map against `{}` and a Date against a string)");
  assert.ok(back.closings instanceof Map && back.seen instanceof Set && back.when instanceof Date && back.nested[0] instanceof Map);
  assert.equal(back.closings.get(2846), 1_790_000_000_000, "the key is still the NUMBER 2846, which an object's string key would not be");
  assert.ok(back.nested[0].get("inner")?.get(1) instanceof Set, "and a Map inside a Map inside an array survives");
});

test("POSITIVE CONTROL: the same arguments written with a bare JSON.stringify do NOT come back equal, so the check above can fail", () => {
  const arguments_ = TYPED_ARGS();
  const bare = JSON.parse(JSON.stringify({ tick: FIRST_TICK, args: arguments_, orders: [] }), reviveShadowValue).args;
  assert.throws(() => assert.deepEqual(bare, arguments_), "the reviver cannot rebuild what was never tagged");
  assert.deepEqual(bare.closings, {}, "the defect itself: a Map written as `{}`");
  assert.equal(typeof bare.when, "string", "and a Date written as a string");
});

test("a record with no tags at all reads unchanged, and so does an object whose `$type` is some other value", () => {
  const legacy = { tick: FIRST_TICK, args: FIXTURE_ARGS(), orders: [{ cause: "x" }] };
  assert.deepEqual(parseShadowRecord(JSON.stringify(legacy)), legacy, "a tick file written before #2858 still reads");
  const strangers = { a: { $type: "Weird", entries: [[1, 2]] }, b: { $type: "Map" }, c: { $type: "Map", entries: [[1, 2, 3]] }, d: { $type: "Date", iso: 5 }, e: { $type: 7 } };
  assert.deepEqual(parseShadowRecord(JSON.stringify(strangers)), strangers, "an unknown tag, or a known tag of the wrong shape, is returned as it was");
});

test("an invalid Date survives as an invalid Date, and an empty Map and Set as empty ones", () => {
  const { encoded } = encodeShadowValue({ d: new Date(NaN), m: new Map(), s: new Set() });
  const back = parseShadowRecord(JSON.stringify(encoded));
  assert.ok(back.d instanceof Date && Number.isNaN(back.d.getTime()));
  assert.deepEqual([back.m, back.s], [new Map(), new Set()]);
});

test("a class instance in `args`: ONE diagnostic naming its key path and constructor, no throw, and the file is still written", () => {
  class Surprise { value = 1; }
  const lines: string[] = [];
  const { result, text } = tapAndRead({ ...TYPED_ARGS(), prs: [{ number: 7, extra: new Surprise() }] }, lines);
  assert.equal(result.recorded, true, "the tick carries on and the record is on disk");
  assert.match(result.diagnostic ?? "", /args\.prs\[0\]\.extra is a Surprise/, "the key path and the constructor");
  assert.equal(lines.length, 1, "exactly one diagnostic, not zero (positive control) and not one per field");
  assert.match(lines[0], /^shadow-reads: args\.prs\[0\]\.extra is a Surprise/);
  assert.ok(text !== null && parseShadowRecord(text).args.closings instanceof Map, "and the Map beside it was still tagged");
});

test("POSITIVE CONTROL: the same arguments with plain objects only produce NO diagnostic, so the one above is the class's doing", () => {
  const lines: string[] = [];
  const { result } = tapAndRead({ ...TYPED_ARGS(), prs: [{ number: 7, extra: { value: 1 } }] }, lines);
  assert.deepEqual([result.recorded, result.diagnostic, lines], [true, undefined, []]);
});

test("a bigint, a function and a symbol are named and left out, and a plain object carrying a known `$type` is named as ambiguous", () => {
  const { diagnostics, encoded } = encodeShadowValue({ big: 1n, fn: () => 1, sym: Symbol("s"), lookalike: { $type: "Set", values: [1] }, ok: 1 });
  assert.equal(diagnostics.length, 4);
  assert.match(diagnostics.join("\n"), /args\.big is a bigint/);
  assert.match(diagnostics.join("\n"), /args\.fn is a function/);
  assert.match(diagnostics.join("\n"), /args\.sym is a symbol/);
  assert.match(diagnostics.join("\n"), /args\.lookalike holds \$type "Set"/);
  assert.equal(JSON.stringify(encoded).includes("\"big\""), false, "the bigint did not make `JSON.stringify` throw");
});

test("a tick of 40 unencodable values logs a bounded number of lines, and says that it stopped listing", () => {
  const { diagnostics } = encodeShadowValue({ many: Array.from({ length: 40 }, () => 1n) });
  assert.equal(diagnostics.length, 11, "ten named, then one line saying more were left out");
  assert.match(diagnostics[10], /and more/);
});

test("a cycle through a Map is named by its key path, and still a diagnostic and not a throw from `tapShadowReads`", () => {
  const loop = new Map<string, unknown>();
  loop.set("self", loop);
  const lines: string[] = [];
  const { result, text } = tapAndRead({ loop }, lines);
  assert.equal(result.recorded, false);
  assert.match(result.diagnostic ?? "", /circular structure at args\.loop\.entries\[0\]\[1\]/);
  assert.equal(text, null);
});
