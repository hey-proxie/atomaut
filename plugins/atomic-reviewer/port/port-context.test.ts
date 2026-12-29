/** The line of git work for each clone: one piece at a time, in the order asked for. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { onClone } from "./port-context.ts";
import type { Context, Seat } from "./port-context.types.ts";

const seatOf = (clone: string): Seat => ({ label: "reviewer-7", number: 7, key: "primary", pullRepository: "acme/widgets", clone });

test("git work that fails gives its own caller the failure, and the work behind it in the same clone still runs", async () => {
  const context = { checkouts: new Map() } as unknown as Context;
  const failure = new Error("git fetch failed");
  const first = onClone(context, seatOf("widgets"), async () => { throw failure; });
  const second = onClone(context, seatOf("widgets"), async () => "fetched");
  await assert.rejects(first, failure);
  assert.equal(await second, "fetched");
});

test("work in one clone does not wait for the work under way in another", async () => {
  const context = { checkouts: new Map() } as unknown as Context;
  const held = Promise.withResolvers<string>();
  const slow = onClone(context, seatOf("widgets"), () => held.promise);
  assert.equal(await onClone(context, seatOf("gadgets"), async () => "fetched"), "fetched");
  held.resolve("late");
  assert.equal(await slow, "late");
});
