/** Work started and not waited for: what its end sets free, and in which order. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { endingWith, holdWhileRunning, onceEnded, startAfter } from "./running-work.ts";

const FAILURE = new Error("the work failed");

test("work leaves the map before anything that awaits it goes on, whether it succeeds or fails", async () => {
  const running = new Map<string, Promise<string>>();
  assert.equal(await holdWhileRunning(running, "a", Promise.resolve("done")), "done");
  assert.equal(running.size, 0);
  await assert.rejects(holdWhileRunning(running, "a", Promise.reject(FAILURE)), FAILURE);
  assert.equal(running.size, 0);
});

test("the end of older work does not remove newer work held under the same key", async () => {
  const running = new Map<string, Promise<unknown>>();
  const older: PromiseWithResolvers<void> = Promise.withResolvers();
  const newer: PromiseWithResolvers<void> = Promise.withResolvers();
  void holdWhileRunning(running, "a", older.promise);
  void holdWhileRunning(running, "a", newer.promise);
  older.resolve();
  await older.promise;
  assert.equal(running.get("a"), newer.promise);
});

test("what follows work runs once, on either outcome", async () => {
  const ends: string[] = [];
  const failed = Promise.reject(FAILURE);
  onceEnded(Promise.resolve(), () => { ends.push("succeeded"); });
  onceEnded(failed, () => { ends.push("failed"); });
  await assert.rejects(failed, FAILURE);
  assert.deepEqual(ends, ["succeeded", "failed"]);
});

test("work that ends with a step gives its own answer or failure, after the step ran", async () => {
  const steps: string[] = [];
  const step = (): void => { steps.push("step"); };
  assert.equal(await endingWith(Promise.resolve("done"), step), "done");
  await assert.rejects(endingWith(Promise.reject(FAILURE), step), FAILURE);
  assert.deepEqual(steps, ["step", "step"]);
});

test("work that waits its turn starts after the earlier work ended, and a failure before it does not stop it", async () => {
  const earlier: PromiseWithResolvers<void> = Promise.withResolvers();
  const steps: string[] = [];
  const later = startAfter(earlier.promise, async () => { steps.push("later"); return steps.length; });
  steps.push("asked");
  earlier.reject(FAILURE);
  assert.equal(await later, 2);
  assert.deepEqual(steps, ["asked", "later"]);
});
