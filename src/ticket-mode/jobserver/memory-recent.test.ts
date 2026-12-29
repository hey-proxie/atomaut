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
const OTHER = `${UNIT_A}-cmd-8.scope`;

/** What the host has available once both commands of {@link twoRunning} use little. */
const QUIET = FLOOR + 11.3 * GB;

/** `count` looks at the command of `made`, 30 seconds apart, at which it uses `gigabytes`. */
function looks(made: MadeDesk, count: number, { gigabytes }: Used): void {
  for (let each = 0; each < count; each++) look(made, { bytes: gigabytes * GB });
}

/** A look at the host of `made`, `seconds` later, with `availableBytes` free where the command's scope uses `bytes`. */
function look(made: MadeDesk, { bytes, seconds = 30, availableBytes = 30 * GB }: RecentLook): void {
  const scopes = bytes === undefined ? [] : [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes })];
  Object.assign(made.world, { sample: hostSample({ availableBytes, scopes }), now: made.world.now + seconds * 1000 });
  made.desk.sweep();
}

/** An ask, made by a third process, for `gigabytes`. */
const reading = (gigabytes: number): Ask => ({ pid: 2, name: "reading", jobs: 1, memoryBytes: gigabytes * GB, wait: true });

/** A desk with two commands of 4 GB booked that are both seen to use 3.3, on a host that has too little left for a third of 4.5. */
function twoRunning(): MadeDesk {
  const made = running();
  present(asked(made.desk, { pid: 3, name: "more", scope: OTHER, capsApart: true, wait: true, jobs: 8 }).answers[0], "the desk's answer");
  for (let each = 0; each < 3; each++) lookAtBoth(made, 3.3 * GB, FLOOR + 6.5 * GB);
  return made;
}

/** A desk with a command of 8 GB allowed, whose scope is in `SCOPE`, with `over` for what else its ask names. */
function running(over: Partial<Ask> = {}): MadeDesk {
  const made = madeUpDesk();
  const answer = present(asked(made.desk, { pid: 1, name: "tests", scope: SCOPE, capsApart: true, wait: true, jobs: 8, ...over }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  return made;
}

/** `count` looks at which both commands of the made desk `made` use little, so the host has {@link QUIET} available. */
function quiet(made: MadeDesk, count: number): void {
  for (let each = 0; each < count; each++) lookAtBoth(made, 0.9 * GB, QUIET);
}

/** A look, 30 seconds later, at the host of `made` with `availableBytes` free where both commands use `bytes`. */
function lookAtBoth(made: MadeDesk, bytes: number, availableBytes: number): void {
  const scopes = [SCOPE, OTHER].map((scope) => scopeSample({ unit: UNIT_A, scope, bytes }));
  Object.assign(made.world, { sample: hostSample({ availableBytes, scopes }), now: made.world.now + 30_000 });
  made.desk.sweep();
}

const first = ({ desk }: MadeDesk): Lease => desk.leases()[0];
const tenths = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

test("HEY-560: a booking comes down after a quiet time and a waiting run starts on what it gave back", () => {
  const made = twoRunning();
  const next = asked(made.desk, reading(4.5));
  assert.equal(next.answers.at(-1)?.ok, false, "within 3 minutes of the peak the bookings hold");
  quiet(made, 10);
  assert.equal(next.answers.at(-1)?.ok, true, JSON.stringify(made.desk.waiting()));
});

test("HEY-560: of two lowered runs one grows back to its start booking, and the host keeps its floor and reserve", () => {
  const made = twoRunning();
  quiet(made, 14);
  const answered = [6, 5.5].map((gigabytes) => asked(made.desk, reading(gigabytes)).answers.at(-1)?.ok);
  assert.deepEqual(answered, [false, true], "what one of them could grow back is not lent");
  look(made, { bytes: 4 * GB, availableBytes: QUIET - 5.5 * GB - 3.1 * GB, seconds: 5 });
  assert.equal(tenths(first(made).memoryBytes), 4);
});

test("HEY-560: a new ask waits while a raised booking is not covered", () => {
  const made = running();
  looks(made, 14, { gigabytes: 0.9 });
  look(made, { bytes: 3.3 * GB, availableBytes: FLOOR + GB, seconds: 5 });
  assert.equal(tenths(first(made).memoryBytes), 4, "raised at once, with no room for it");
  const next = asked(made.desk, { pid: 2, name: "reading", jobs: 1, memoryBytes: GB, wait: true });
  assert.equal(next.answers.at(-1)?.ok, false, JSON.stringify(made.desk.leases()));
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

test("HEY-560: a wide run comes down on its recent use too, and owes what it gave up", () => {
  const made = running({ wide: true });
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 14, { gigabytes: 0.9 });
  assert.ok(first(made).memoryBytes < 3 * GB, JSON.stringify(first(made)));
  assert.ok((first(made).startBytes ?? 0) > first(made).memoryBytes);
});

test("HEY-560: a use of less than 3 minutes ago holds the booking, though longer than that has been watched", () => {
  const made = running();
  looks(made, 8, { gigabytes: 0.9 });
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 5, { gigabytes: 0.9 });
  assert.equal(tenths(first(made).memoryBytes), 4);
});

test("HEY-560: a lowered run that parks resumes at its start booking, so what it may grow back to is asked for again", () => {
  const made = running();
  looks(made, 14, { gigabytes: 0.9 });
  made.desk.park(1, {});
  assert.equal(tenths(first(made).parked?.memoryBytes ?? 0), 4);
});

test("HEY-560: a run that does not use more than it books is not booked its old peak without room", () => {
  const made = running();
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 14, { gigabytes: 0.9 });
  const booked = first(made).memoryBytes;
  look(made, { seconds: 5, availableBytes: FLOOR });
  look(made, { bytes: 0.9 * GB, seconds: 5, availableBytes: FLOOR });
  assert.equal(first(made).memoryBytes, booked);
});

test("HEY-560: without room a run that uses a little more than it books is raised by that use, not to its old peak", () => {
  const made = running();
  looks(made, 1, { gigabytes: 3.3 });
  looks(made, 14, { gigabytes: 0.9 });
  look(made, { seconds: 5, availableBytes: FLOOR });
  look(made, { bytes: 2 * GB, seconds: 5, availableBytes: FLOOR });
  assert.equal(tenths(first(made).memoryBytes), 2.5);
});
