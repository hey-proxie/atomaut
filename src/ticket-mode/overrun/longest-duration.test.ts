import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { KEPT_MS, longestDuration } from "./longest-duration.ts";

const jobAt = (job: number): string => `https://github.com/o/r/actions/runs/${job}/job/1`;
const askedOf = (job: number) => ({ repository: "o/r", name: "ui", detailsUrl: jobAt(job) });
const isNeverTooShort = () => false;

/** A context over a fake code host that knows `past` for the jobs 1 and 2, with a clock the test sets. */
function world(past: readonly number[]) {
  const clock = { ms: 0 };
  const host = createFakeCodeHost("worker-bot");
  for (const job of [1, 2]) host.checksAndClaims.usualDurations.set(jobAt(job), past);
  const context = { codeHost: host, now: () => clock.ms } as unknown as PoolContext;
  return { clock, context, reads: () => host.calls.filter((call) => call.startsWith("readUsualDurations")).length };
}

test("HEY-548: an answer is kept for a day, and read again once it is a day old", async () => {
  const { clock, context, reads } = world([1, 2, 3, 4, 5]);
  await longestDuration(context, askedOf(1), isNeverTooShort);
  clock.ms = KEPT_MS - 1;
  await longestDuration(context, askedOf(1), isNeverTooShort);
  assert.equal(reads(), 1);
  clock.ms = 24 * 60 * 60_000;
  await longestDuration(context, askedOf(1), isNeverTooShort);
  assert.equal(reads(), 2);
});

test("HEY-548: another job of the name takes the kept answer unless it would have the check stopped", async () => {
  const { context, reads } = world([1, 2, 3, 4, 5]);
  await longestDuration(context, askedOf(1), isNeverTooShort);
  assert.equal(await longestDuration(context, askedOf(2), isNeverTooShort), 5);
  assert.equal(reads(), 1);
  await longestDuration(context, askedOf(2), () => true);
  assert.equal(reads(), 2);
});

test("HEY-548: an answer of too few durations is taken for another job of the name, since it stops nothing", async () => {
  const { context, reads } = world([1]);
  await longestDuration(context, askedOf(1), isNeverTooShort);
  assert.equal(await longestDuration(context, askedOf(2), () => true), null);
  assert.equal(reads(), 1);
});
