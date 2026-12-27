import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_FRAME, runningIn } from "./naming.ts";
import { profileOf } from "./profile-fixture.test.support.ts";

const ALL = { from: 0, to: 10_000_000 };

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
