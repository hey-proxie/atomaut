import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { holdEndOf, mergeHoldEndsPath, recordHoldEnd } from "./ends.ts";

const DAY = 24 * 60 * 60_000;

test("HEY-585: the last end of each pull request is kept, and one older than 7 days is dropped on the next write", async () => {
  const state = temporaryDirectory("hold-ends-");
  assert.equal(await holdEndOf(state, "a"), undefined);
  await recordHoldEnd(state, { url: "a", at: DAY });
  await recordHoldEnd(state, { url: "b", at: 2 * DAY });
  await recordHoldEnd(state, { url: "b", at: 8 * DAY });
  const ends = await Promise.all(["a", "b"].map((url) => holdEndOf(state, url)));
  assert.deepEqual(ends, [DAY, 8 * DAY], "7 days old is kept");
  await recordHoldEnd(state, { url: "c", at: 8 * DAY + 1 });
  const written = readFileSync(mergeHoldEndsPath(state), "utf8");
  assert.deepEqual(JSON.parse(written), { b: 8 * DAY, c: 8 * DAY + 1 });
});

test("HEY-585: an unreadable record knows no end and the next write replaces it, and a write that fails throws nothing", async () => {
  const state = temporaryDirectory("hold-ends-");
  mkdirSync(dirname(mergeHoldEndsPath(state)), { recursive: true });
  writeFileSync(mergeHoldEndsPath(state), "not json");
  assert.equal(await holdEndOf(state, "a"), undefined);
  await recordHoldEnd(state, { url: "a", at: 1 });
  assert.equal(await holdEndOf(state, "a"), 1);
  mkdirSync(`${mergeHoldEndsPath(state)}.tmp`);
  await recordHoldEnd(state, { url: "a", at: 2 });
  assert.equal(await holdEndOf(state, "a"), 1);
});

test("HEY-585: two ends written at once are both kept", async () => {
  const state = temporaryDirectory("hold-ends-");
  await Promise.all(["a", "b"].map((url) => recordHoldEnd(state, { url, at: 1 })));
  const ends = await Promise.all(["a", "b"].map((url) => holdEndOf(state, url)));
  assert.deepEqual(ends, [1, 1]);
});
