import assert from "node:assert/strict";
import { test } from "node:test";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { idleIn, NO_FRAME, runningIn } from "./naming.ts";
import { profileOf } from "./profile-fixture.test.support.ts";

const ALL = { from: 0, to: 10_000_000 };
const WATCHER_FILE = fileURLToPath(new URL("./watcher.ts", import.meta.url));
const WATCHER_PATH = relative("/checkout", WATCHER_FILE);

test("a gap between two samples belongs to the sample that ends it", () => {
  const profile = profileOf([["(idle)", 10], ["lstatSync > found", 4_000], ["spin", 20]]);
  assert.equal(runningIn(profile, ALL, "/checkout"), "lstatSync at src/found.ts:105 < src/gather.ts:142");
});

test("only the part of a gap within the held stretch counts", () => {
  const profile = profileOf([["spin", 3_000], ["lstatSync > found", 2_000]]);
  assert.equal(runningIn(profile, { from: 0, to: 3_500_000 }, "/checkout"), "spin at src/spin.ts:5");
  assert.equal(runningIn(profile, { from: 2_900_000, to: 5_000_000 }, "/checkout"), "lstatSync at src/found.ts:105 < src/gather.ts:142");
});

test("of many small calls it names the frames with the most time, then their longest call", () => {
  const small = Array.from({ length: 20 }, () => ["lstatSync > found", 60] as const);
  const profile = profileOf([...small, ["readFileSync > found", 500], ["spin", 1_000]]);
  assert.equal(runningIn(profile, ALL, "/checkout"), "lstatSync at src/found.ts:105 < src/gather.ts:142");
});

test("a frame of a package is not one of ours", () => {
  assert.equal(runningIn(profileOf([["parse > library > found", 2_000]]), ALL, "/checkout"), "parseYaml at src/found.ts:105 < src/gather.ts:142");
});

test("no more than three frames of ours are named", () => {
  assert.equal(runningIn(profileOf([["spin > one > two > three", 2_000]]), ALL, "/checkout"), "spin at src/spin.ts:5 < src/one.ts:1 < src/two.ts:1");
});

test("a hold V8 spent in no function of the program says so, and so does a stretch with no sample but idle ones", () => {
  assert.equal(runningIn(profileOf([["(garbage collector)", 2_000], ["spin", 10]]), ALL, "/checkout"), NO_FRAME);
  assert.equal(runningIn(profileOf([["(idle)", 2_000]]), ALL, "/checkout"), NO_FRAME);
});

test("the ledger's wrapper of a spawn and the seams are never named as the caller", () => {
  assert.equal(runningIn(profileOf([["execFileSync > ledger > seam > found", 2_000]]), ALL, "/checkout"), "execFileSync at src/found.ts:105 < src/gather.ts:142");
});

test("a gap that only the watcher's own sample ends is not the watcher's doing", () => {
  assert.equal(runningIn(profileOf([["tick", 2_000]]), ALL, "/checkout"), NO_FRAME);
  assert.equal(runningIn(profileOf([["spin > tick", 2_000]]), ALL, "/checkout"), `spin at src/spin.ts:5 < ${WATCHER_PATH}:1`);
});

test("the idle time of a stretch is its idle samples' time within it", () => {
  const profile = profileOf([["(idle)", 100], ["spin", 500], ["(idle)", 50]]);
  assert.equal(idleIn(profile, ALL), 150_000);
  assert.equal(idleIn(profile, { from: 60_000, to: 620_000 }), 60_000);
});

test("one call sampled under two nodes of the same frames has both times counted", () => {
  const profile = profileOf([["lstatSync > found", 600], ["lstatSync > ledger > found", 600], ["readFileSync > found", 1_000]]);
  assert.equal(runningIn(profile, ALL, "/checkout"), "lstatSync at src/found.ts:105 < src/gather.ts:142");
});

test("a stack with no frame of ours is named by its call, one of V8's own entries by none, and a function with no name as anonymous", () => {
  assert.equal(runningIn(profileOf([["parse", 2_000]]), ALL, "/checkout"), "parse");
  assert.equal(runningIn(profileOf([["(program)", 2_000]]), ALL, "/checkout"), NO_FRAME);
  assert.equal(runningIn(profileOf([["anonymous", 2_000]]), ALL, "/checkout"), "an anonymous function at src/spin.ts:9");
});

test("a profile with no sample names nothing, and a stretch with no idle sample had no idle time", () => {
  assert.equal(runningIn({ nodes: [], startTime: 0, endTime: 1 }, ALL, "/checkout"), NO_FRAME);
  assert.equal(idleIn(profileOf([["(idle)", 100], ["spin", 500]]), { from: 200_000, to: 500_000 }), 0);
});
