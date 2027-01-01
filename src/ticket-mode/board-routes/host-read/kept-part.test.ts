import assert from "node:assert/strict";
import { test } from "node:test";

import { keptPart } from "./kept-part.ts";

/** Long enough that a read that has already answered is never counted late. */
const AMPLE = { boundMs: 5000, now: () => 1000 };
const SHORT = { boundMs: 20, now: () => 1000 };
const never = (): Promise<string> => new Promise(() => {});

test("HEY-660: callers that arrive together share one read", async () => {
  let reads = 0;
  const part = keptPart(async () => (reads += 1), AMPLE);
  const answers = await Promise.all([part(), part(), part()]);
  assert.equal(reads, 1);
  assert.deepEqual(answers.map(({ reading }) => reading?.value), [1, 1, 1]);
  const later = await part();
  assert.equal(later.reading?.value, 2, "a later call reads again");
});

test("HEY-660: a part that does not answer in time gives the last reading with its time, and none before the first", async () => {
  assert.deepEqual(await keptPart(never, SHORT)(), { reading: null, isFresh: false });
  let reads = 0;
  const part = keptPart(() => (++reads === 1 ? Promise.resolve("first") : never()), SHORT);
  assert.deepEqual(await part(), { reading: { value: "first", at: 1000 }, isFresh: true });
  assert.deepEqual(await part(), { reading: { value: "first", at: 1000 }, isFresh: false });
});

test("HEY-660: a part that fails gives the last reading with why, and is read again", async () => {
  let reads = 0;
  const part = keptPart(() => (++reads === 2 ? Promise.reject(new Error("disk gone")) : Promise.resolve(reads)), AMPLE);
  await part();
  assert.deepEqual(await part(), { reading: { value: 1, at: 1000 }, isFresh: false, why: "disk gone" });
  const again = await part();
  assert.equal(again.reading?.value, 3);
});
