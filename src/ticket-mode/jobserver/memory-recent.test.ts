/** HEY-560: a running booking follows what its command used of late, and its limit stays */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { RecentLook, Used } from "./desk-memory.test.types.ts";
import type { Ask, Lease } from "./index.types.ts";

const SCOPE = `${UNIT_A}-cmd-9.scope`;

/** `count` looks at the command of `made`, 30 seconds apart, at which it uses `gigabytes` and the host has `availableBytes` free. */
function looks(made: MadeDesk, count: number, { gigabytes, availableBytes }: Used): void {
  for (let each = 0; each < count; each++) look(made, { bytes: gigabytes * GB, availableBytes });
}

/** A look at the host of `made`, `seconds` later, with `availableBytes` free where the command's scope uses `bytes`. */
function look(made: MadeDesk, { bytes, seconds = 30, availableBytes = 30 * GB }: RecentLook): void {
  const scopes = bytes === undefined ? [] : [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes })];
  Object.assign(made.world, { sample: hostSample({ availableBytes, scopes }), now: made.world.now + seconds * 1000 });
  made.desk.sweep();
}

/** A desk with a command of 8 GB allowed, whose scope is in `SCOPE`, with `over` for what else its ask names. */
function running(over: Partial<Ask> = {}): MadeDesk {
  const made = madeUpDesk();
  const answer = present(asked(made.desk, { pid: 1, name: "tests", scope: SCOPE, capsApart: true, wait: true, jobs: 8, ...over }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  return made;
}

const first = ({ desk }: MadeDesk): Lease => desk.leases()[0];
const tenths = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

test("HEY-560: a booking comes down after a quiet time and a waiting run starts on what it gave back, above the floor and the reserve", () => {
  const made = running();
  looks(made, 3, { gigabytes: 3.3, availableBytes: FLOOR + 6 * GB });
  looks(made, 1, { gigabytes: 0.9, availableBytes: FLOOR + 6 * GB });
  const next = asked(made.desk, { pid: 2, name: "reading", jobs: 1, memoryBytes: 3 * GB, wait: true });
  looks(made, 4, { gigabytes: 0.9, availableBytes: FLOOR + 6 * GB });
  assert.equal(next.answers.at(-1)?.ok, false, "within 3 minutes of the peak the booking holds");
  assert.equal(tenths(first(made).memoryBytes), 4);
  looks(made, 6, { gigabytes: 0.9, availableBytes: FLOOR + 6 * GB });
  assert.equal(next.answers.at(-1)?.ok, true, JSON.stringify(made.desk.waiting()));
  assert.ok(first(made).memoryBytes < 3 * GB, `${tenths(first(made).memoryBytes)}`);
});

test("HEY-560: what was given back never includes the host's floor or the reserve for short work", () => {
  const made = running();
  looks(made, 1, { gigabytes: 3.3, availableBytes: FLOOR + 4 * GB });
  const next = asked(made.desk, { pid: 2, name: "reading", jobs: 1, memoryBytes: 3 * GB, wait: true });
  looks(made, 20, { gigabytes: 0.9, availableBytes: FLOOR + 4 * GB });
  assert.equal(next.answers.at(-1)?.ok, false, "4 GB above the floor less 2 for short work holds no 3 GB beside the booking");
});

test("HEY-560: a run that grows again keeps its limit, and is booked up at the next look while the host has room", () => {
  const made = running();
  const allowed = first(made).allowedBytes;
  looks(made, 14, { gigabytes: 0.9 });
  assert.ok(first(made).memoryBytes < 3 * GB);
  assert.equal(first(made).allowedBytes, allowed);
  look(made, { bytes: 5 * GB, seconds: 5 });
  assert.deepEqual([tenths(first(made).memoryBytes), first(made).allowedBytes], [6, allowed]);
});

test("HEY-560: with no room a run that grows again is booked what it uses, and its limit still stands", () => {
  const made = running();
  const allowed = first(made).allowedBytes;
  looks(made, 14, { gigabytes: 0.9 });
  look(made, { bytes: 5 * GB, seconds: 5, availableBytes: FLOOR });
  assert.deepEqual([tenths(first(made).memoryBytes), first(made).allowedBytes], [5, allowed]);
});

test("HEY-560: nothing goes under the highest use before 3 minutes are watched", () => {
  const made = running();
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 5, { gigabytes: 0.9 });
  assert.equal(tenths(first(made).memoryBytes), 4);
  looks(made, 2, { gigabytes: 0.9 });
  assert.ok(first(made).memoryBytes < 4 * GB);
});

test("HEY-560: the watch starts anew after a look that did not see the scope, and after a resume", () => {
  const unseen = running();
  looks(unseen, 14, { gigabytes: 0.9 });
  look(unseen, { seconds: 5 });
  looks(unseen, 1, { gigabytes: 0.9 });
  const made = running();
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 14, { gigabytes: 0.9 });
  const by = {};
  made.desk.park(1, by);
  look(made, { bytes: 0.9 * GB });
  made.desk.unpark(1, by);
  looks(made, 5, { gigabytes: 0.9 });
  assert.equal(tenths(first(made).memoryBytes), 4, "back to the highest use");
});

test("HEY-560: an elastic lease keeps its highest use, since its figure is for each job", () => {
  const made = running({ elastic: true, jobs: 4 });
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 30, { gigabytes: 0.9 });
  assert.equal(tenths(first(made).memoryBytes), 4);
});

test("HEY-560: the watch starts anew after a host that could not be read", () => {
  const made = running();
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 14, { gigabytes: 0.9 });
  const booked = first(made).memoryBytes;
  Object.assign(made.world, { sample: { unavailable: "no /proc", at: 0, cores: 16, freeBytes: GB }, now: made.world.now + 240_000 });
  made.desk.sweep();
  looks(made, 1, { gigabytes: 0.9 });
  assert.ok(first(made).memoryBytes > booked, "back to the highest use");
});
