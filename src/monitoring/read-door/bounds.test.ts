/** HEY-592: the door's two bounds on its own work: the slots of its reads, and how much of a store's answer it keeps. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { standIn } from "./door.test.support.ts";
import { DOOR_LIMITS } from "./limits.ts";
import { slotsOf } from "./slots.ts";
import { postedToStore } from "./store.ts";

test("one that waited too long leaves the others in the queue: the next one waiting still gets the slot", async () => {
  const take = slotsOf(1, 200);
  const first = await take();
  const gaveUp = take();
  await sleep(100);
  const second = take();
  assert.equal(await gaveUp, null);
  first?.();
  assert.notEqual(await second, null);
});

test("no more than the limit of a store's answer is kept", async () => {
  const store = await standIn(() => ({ text: "x".repeat(100) }));
  const limits = { ...DOOR_LIMITS, storeBytes: 10 };
  const answer = await postedToStore({ url: store.url, body: new URLSearchParams(), signal: AbortSignal.timeout(5000), limits });
  assert.deepEqual([answer.text, answer.isStopped], ["x".repeat(10), true]);
});
