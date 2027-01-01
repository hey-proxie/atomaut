import assert from "node:assert/strict";
import { test } from "node:test";

import type { Task, Waiting } from "./calibrate.types.ts";
import { Slots } from "./slots.ts";

test("tasks run while their weights fit, in the order asked, and one over the capacity runs alone", async () => {
  const room = new Slots(4);
  const log: string[] = [];
  const ends = new Map<string, Waiting["start"]>();
  const held = (name: string): Task<void> => () => holding(name);
  const holding = (name: string) => new Promise<void>((end) => { log.push(name); ends.set(name, end); });
  const task = (name: string, weight: number) => room.run(weight, held(name));
  const all = [task("a", 2), task("b", 2), task("wide", 12), task("c", 1)];
  const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  await turn();
  assert.deepEqual(log, ["a", "b"]);
  ends.get("a")?.();
  await turn();
  assert.deepEqual(log, ["a", "b"]);
  ends.get("b")?.();
  await turn();
  assert.deepEqual(log, ["a", "b", "wide"]);
  ends.get("wide")?.();
  await turn();
  ends.get("c")?.();
  await Promise.all(all);
  assert.deepEqual(log, ["a", "b", "wide", "c"]);
});

test("a task that throws gives its room back", async () => {
  const room = new Slots(1);
  await assert.rejects(room.run(1, () => Promise.reject(new Error("no"))), /no/);
  assert.equal(await room.run(1, () => Promise.resolve(7)), 7);
});
