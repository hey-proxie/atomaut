/** HEY-525: a command that names no memory books what it is known to use, and gives the rest back while it runs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOOR, GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Ask, Lease } from "./index.types.ts";

const SCOPE = `${UNIT_A}-cmd-9.scope`;
const MINUTE = 60_000;

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

/** A run's command: in a scope, from a client that caps by what it is allowed. */
const run = (over: Partial<Ask> = {}) => ({ pid: 1, name: "tests", scope: SCOPE, capsApart: true, wait: true, ...over });

/** A look at the host a `minutes` later, with the command's scope using `bytes`. */
function look({ desk, world }: MadeDesk, bytes: number, minutes = 1, availableBytes = 30 * GB): void {
  world.sample = hostSample({ availableBytes, scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes })] });
  world.now += minutes * MINUTE;
  desk.sweep();
}

const figures = ({ desk }: MadeDesk): number[] => {
  const [lease] = desk.leases();
  return [lease!.memoryBytes, lease!.allowedBytes ?? lease!.memoryBytes];
};

const tenths = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

test("HEY-525: a command with no --memory and a recorded peak of 0.4 GB books that and the margin, from its own history", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "command:o/r:.:0123456789abcdef": [{ memoryBytes: 0.4 * GB, cores: 1, at: 0 }] };
  assert.equal(tenths(granted(asked(desk, run({ command: "o/r:.:0123456789abcdef" }))).memoryBytes * 10), 4.8);
});

test("HEY-525: the same from the history of its name alone, made with another number of jobs", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:tests": [{ memoryBytes: 0.4 * GB, cores: 1, at: 0, jobs: 2 }] };
  assert.equal(tenths(granted(asked(desk, run({ command: "o/r:.:0123456789abcdef" }))).memoryBytes * 10), 4.8);
});

test("HEY-525: a command nothing is known of books half a gigabyte a job, is allowed one, and has as many jobs as fit at one", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  const lease = granted(asked(made.desk, run()));
  assert.deepEqual([lease.jobs, lease.memoryBytes, lease.allowedBytes], [8, 4 * GB, 8 * GB]);
});

test("HEY-525: an unknown command that stays small gives memory back, and a waiting one starts", () => {
  const made = madeUpDesk();
  const { desk } = made;
  made.world.sample = hostSample({ availableBytes: FLOOR + 12 * GB });
  assert.deepEqual([granted(asked(desk, run({ jobs: 9 }))).memoryBytes, figures(made)[1]], [4.5 * GB, 9 * GB]);
  made.world.sample = hostSample({ availableBytes: FLOOR + 6 * GB, scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: 0.4 * GB })] });
  const next = asked(desk, { pid: 2, name: "reading", jobs: 1, memoryBytes: 3 * GB, wait: true });
  desk.sweep();
  assert.equal(next.answers.at(-1)!.ok, false);
  assert.deepEqual(desk.waiting()[0]!.unused, [{ name: "tests", bookedBytes: 4.5 * GB, peakBytes: 0.4 * GB }]);
  for (let minute = 0; minute < 3 && !next.answers.at(-1)!.ok; minute++) look(made, 0.4 * GB, 1, FLOOR + 6 * GB);
  assert.equal(granted(next).name, "reading");
  assert.equal(desk.leases()[0]!.memoryBytes < 4.5 * GB, true);
});

test("HEY-525: a command that grows after giving back is booked up at the next look, and is still allowed what it was", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  for (let minute = 0; minute < 6; minute++) look(made, 0.4 * GB);
  assert.deepEqual(figures(made).map(tenths), [0.9, 9]);
  look(made, 5 * GB, 0);
  assert.deepEqual(figures(made).map(tenths), [6, 9]);
});

test("HEY-525: growth with little memory free is booked only as far as there is, and never over what is allowed", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  for (let minute = 0; minute < 6; minute++) look(made, 0.4 * GB);
  look(made, 5 * GB, 0, FLOOR);
  assert.equal(tenths(figures(made)[0]!), 5);
  look(made, 12 * GB, 0);
  assert.equal(tenths(figures(made)[0]!), 9);
});

test("HEY-525: nothing goes back before a minute, then half each minute, and the last half gigabyte at once", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  look(made, 0.4 * GB, 59 / 60);
  assert.equal(tenths(figures(made)[0]!), 4.5);
  look(made, 0.4 * GB, 1 / 60);
  assert.equal(tenths(figures(made)[0]!), 2.7);
  look(made, 0.4 * GB, 0);
  assert.equal(tenths(figures(made)[0]!), 2.7);
  look(made, 0.4 * GB);
  assert.equal(tenths(figures(made)[0]!), 1.8);
  look(made, 0.4 * GB);
  assert.equal(tenths(figures(made)[0]!), 1.3);
  look(made, 0.4 * GB);
  assert.equal(tenths(figures(made)[0]!), 0.9);
});

test("HEY-525: the parts of a command's scope count as its own", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  made.world.sample = hostSample({ scopes: [SCOPE, `${UNIT_A}-cmd-91-break-check.scope`].map((scope) => scopeSample({ unit: UNIT_A, scope, bytes: GB })) });
  made.desk.sweep();
  assert.equal(made.desk.leases()[0]!.peakBytes, 2 * GB);
});

test("HEY-525: a lease keeps its booking while its scope is not seen, when it named memory, or when it is detached", () => {
  for (const [over, seen] of [[{ jobs: 4 }, false], [{ jobs: 4, memoryBytes: 4 * GB }, true], [{ jobs: 4, detached: true }, true]] as const) {
    const made = madeUpDesk();
    made.world.units = { 1: UNIT_A };
    const before = granted(asked(made.desk, run(over))).memoryBytes;
    if (seen) look(made, 0.1 * GB, 5);
    else {
      made.world.now += 5 * MINUTE;
      made.desk.sweep();
    }
    assert.equal(made.desk.leases()[0]!.memoryBytes, before, JSON.stringify(over));
  }
});

test("HEY-525: a single command that names no memory gives back too", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ single: true }));
  for (let minute = 0; minute < 3; minute++) look(made, 0.1 * GB);
  assert.equal(tenths(figures(made)[0]!), 0.6);
});

test("HEY-525: an elastic lease keeps the lower figure through a share, which answers what it is allowed", () => {
  const made = madeUpDesk();
  const lease = granted(asked(made.desk, run({ jobs: 4, elastic: true })));
  assert.equal(lease.memoryBytes, 4 * GB);
  for (let minute = 0; minute < 4; minute++) look(made, 0.4 * GB);
  assert.deepEqual(figures(made).map(tenths), [0.9, 4]);
  const answer = made.desk.share({ pid: 1, name: "tests", at: lease.at, startedJobs: 4, perJobBytes: GB, running: 4, scope: SCOPE });
  assert.ok(answer.ok);
  assert.equal(tenths(answer.memoryBytes), tenths(answer.jobs * GB));
  assert.equal(tenths(made.desk.leases()[0]!.memoryBytes), tenths(answer.jobs * made.desk.leases()[0]!.elastic!.perJobBytes));
  assert.equal(tenths(made.desk.leases()[0]!.elastic!.perJobBytes * 10), 2.3);
});

test("HEY-525: a lease taken on by hold gives back when its holder says so, and keeps its booking when it does not", () => {
  const booked = [true, undefined].map((givesBack) => {
    const made = madeUpDesk();
    made.desk.hold({ pid: 1, name: "tests", scope: SCOPE, jobs: 4, memoryBytes: 4 * GB, at: 0, ...(givesBack === undefined ? {} : { givesBack }) });
    for (let minute = 0; minute < 6; minute++) look(made, 0.4 * GB);
    return tenths(figures(made)[0]!);
  });
  assert.deepEqual(booked, [0.9, 4]);
});

test("HEY-525: an elastic lease taken on by hold still gives back once its holder's share has corrected it", () => {
  const made = madeUpDesk();
  const elastic = { startedJobs: 4, perJobBytes: GB };
  made.desk.hold({ pid: 1, name: "tests", scope: SCOPE, jobs: 4, memoryBytes: 4 * GB, at: 0, givesBack: true, elastic });
  made.desk.share({ pid: 1, name: "tests", scope: SCOPE, at: 0, ...elastic, running: 4 });
  for (let minute = 0; minute < 6; minute++) look(made, 0.4 * GB);
  assert.equal(tenths(figures(made)[0]!), 0.9);
});

test("HEY-525: a parked lease stays at nothing, and its minute starts anew once it resumes", () => {
  for (const elastic of [false, true]) {
    const made = madeUpDesk();
    const { desk } = made;
    asked(desk, run({ jobs: 4, elastic }));
    const booked = figures(made)[0];
    const by = {};
    assert.equal(desk.park(1, by), true);
    for (let minute = 0; minute < 3; minute++) look(made, 0.4 * GB);
    assert.equal(desk.leases()[0]!.memoryBytes, 0);
    assert.deepEqual(desk.waiting(), []);
    desk.unpark(1, by);
    look(made, 0.4 * GB, 59 / 60);
    assert.equal(figures(made)[0], booked);
    look(made, 0.4 * GB, 1 / 60);
    assert.equal(figures(made)[0]! < booked!, true);
  }
});

test("HEY-525: an elastic lease that grows has a minute for its new jobs before anything goes back", () => {
  const made = madeUpDesk();
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  asked(made.desk, { pid: 2, name: "other", jobs: 8 });
  const lease = granted(asked(made.desk, run({ jobs: 8, elastic: true })));
  for (let minute = 0; minute < 6; minute++) look(made, 0.4 * GB);
  made.desk.release("lease-1");
  made.world.state = { state: "calm", why: "nothing is stalling", quiet: 0 };
  look(made, 0.4 * GB, 0);
  look(made, 0.4 * GB, 1);
  const before = made.desk.leases()[0]!;
  const answer = made.desk.share({ pid: 1, name: "tests", scope: SCOPE, at: lease.at, startedJobs: lease.jobs, perJobBytes: GB, running: lease.jobs });
  assert.ok(answer.ok && answer.jobs > before.jobs, JSON.stringify(answer));
  const grown = figures(made)[0];
  look(made, 0.4 * GB, 59 / 60);
  assert.equal(figures(made)[0], grown);
});
