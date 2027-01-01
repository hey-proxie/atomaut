/** HEY-525: a command that names no memory books what it is known to use, and gives the rest back while it runs */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Look } from "./desk-memory.test.types.ts";
import type { Ask, Lease } from "./index.types.ts";

const SCOPE = `${UNIT_A}-cmd-9.scope`;
const OTHER_SCOPE = `${UNIT_A}-cmd-8.scope`;
const MINUTE = 60_000;

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

/** A run's command, with `over` for what else it names: in a scope, from a client that caps by what it is allowed. */
const run = (over: Partial<Ask> = {}) => ({ pid: 1, name: "tests", scope: SCOPE, capsApart: true, wait: true, ...over });

/** Whether the lease of `over` still books what it was given after minutes of using little. */
function keptBooking(over: Partial<Ask>): boolean {
  const made = madeUpDesk();
  const before = granted(asked(made.desk, run(over))).memoryBytes;
  look(made, { bytes: 0.1 * GB, minutes: 5 });
  return figures(made)[0] === before;
}

/** What a lease of the ask `over` books while parked, whether it keeps its booking in the minute after it resumes, and whether it then gives back. */
function parkedAndResumed(over: Partial<Ask>) {
  const made = madeUpDesk();
  asked(made.desk, run(over));
  const booked = figures(made)[0];
  const by = {};
  made.desk.park(1, by);
  lookMinutes(made, 3);
  const parked = figures(made)[0];
  made.desk.unpark(1, by);
  look(made, { bytes: 0.4 * GB, minutes: 59 / 60 });
  const isKept = figures(made)[0] === booked;
  look(made, { bytes: 0.4 * GB, minutes: 1 / 60 });
  return [parked, isKept, figures(made)[0] < booked];
}

/** `minutes` looks, a minute apart, at a command of `made` that uses 0.4 GB. */
function lookMinutes(made: MadeDesk, minutes: number): void {
  for (let minute = 0; minute < minutes; minute++) look(made, { bytes: 0.4 * GB });
}

/** A look at the host of the made desk `made` a `minutes` later, with the command's scope using `bytes` and `availableBytes` free. */
function look(made: MadeDesk, { bytes, minutes = 1, availableBytes }: Look): void {
  Object.assign(made.world, { sample: hostUsing(bytes, availableBytes) });
  passed(made.world, minutes * MINUTE);
  made.desk.sweep();
}

/** A host of which `availableBytes` are free, with the command's scope using `bytes`. */
function hostUsing(bytes: number, availableBytes = 30 * GB) {
  const scope = scopeSample({ unit: UNIT_A, scope: SCOPE, bytes });
  return hostSample({ availableBytes, scopes: [scope] });
}

/** Let `ms` pass on the clock of `world`. */
function passed(world: MadeDesk["world"], ms: number): void {
  Object.assign(world, { now: world.now + ms });
}

/** A look, `minutes` later, at a host with `availableBytes` free where the command of `made` and a second one each use `bytes`. */
function lookAtBoth(made: MadeDesk, { bytes, minutes = 1, availableBytes = 30 * GB }: Look): void {
  const scopes = [SCOPE, OTHER_SCOPE].map((scope) => scopeSample({ unit: UNIT_A, scope, bytes }));
  Object.assign(made.world, { sample: hostSample({ availableBytes, scopes }) });
  passed(made.world, minutes * MINUTE);
  made.desk.sweep();
}

const figures = ({ desk }: MadeDesk): number[] => {
  const [lease] = desk.leases();
  return [lease.memoryBytes, lease.allowedBytes ?? lease.memoryBytes];
};

const tenths = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

test("HEY-525: a command with no --memory and a recorded peak of 0.4 GB books that and the margin, from its own history", () => {
  const { desk, world } = madeUpDesk();
  Object.assign(world, { peaks: { "command:o/r:.:0123456789abcdef": [{ memoryBytes: 0.4 * GB, cores: 1, at: 0 }] } });
  const fromHistory = granted(asked(desk, run({ command: "o/r:.:0123456789abcdef" }))).memoryBytes;
  assert.equal(tenths(fromHistory * 10), 4.8);
});

test("HEY-525: the same from the history of its name alone, made with another number of jobs", () => {
  const { desk, world } = madeUpDesk();
  Object.assign(world, { peaks: { "cmd:tests": [{ memoryBytes: 0.4 * GB, cores: 1, at: 0, jobs: 2 }] } });
  const fromName = granted(asked(desk, run({ command: "o/r:.:0123456789abcdef" }))).memoryBytes;
  assert.equal(tenths(fromName * 10), 4.8);
});

test("HEY-525: a command nothing is known of books half a gigabyte a job, is allowed one, and has as many jobs as fit at one", () => {
  const made = madeUpDesk();
  Object.assign(made.world, { sample: hostSample({ availableBytes: 10 * GB + FLOOR }) });
  const lease = granted(asked(made.desk, run()));
  assert.deepEqual([lease.jobs, lease.memoryBytes, lease.allowedBytes], [8, 4 * GB, 8 * GB]);
});

test("HEY-560: a lone command that stays small comes down, and what it gave back is held for it, so nothing more fits", () => {
  const made = madeUpDesk();
  const { desk } = made;
  Object.assign(made.world, { sample: hostSample({ availableBytes: FLOOR + 12 * GB }) });
  const unknown = granted(asked(desk, run({ jobs: 9 })));
  assert.deepEqual([unknown.memoryBytes, figures(made)[1]], [4.5 * GB, 9 * GB]);
  Object.assign(made.world, { sample: hostUsing(0.4 * GB, FLOOR + 6 * GB) });
  const next = asked(desk, { pid: 2, name: "reading", jobs: 1, memoryBytes: 3 * GB, wait: true });
  desk.sweep();
  assert.deepEqual(desk.waiting()[0].unused, [{ name: "tests", bookedBytes: 4.5 * GB, peakBytes: 0.4 * GB }]);
  for (let minute = 0; minute < 3; minute++) look(made, { bytes: 0.4 * GB, availableBytes: FLOOR + 6 * GB });
  assert.deepEqual([next.answers.at(-1)?.ok, desk.leases()[0].memoryBytes < 4.5 * GB], [false, true]);
});

test("HEY-525: a command that grows after giving back is booked up at the next look, and is still allowed what it was", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  lookMinutes(made, 6);
  assert.deepEqual(figures(made).map(tenths), [0.9, 9]);
  look(made, { bytes: 5 * GB, minutes: 0 });
  assert.deepEqual(figures(made).map(tenths), [6, 9]);
});

test("HEY-525: growth with little memory free is booked only as far as there is, and never over what is allowed", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  lookMinutes(made, 6);
  look(made, { bytes: 5 * GB, minutes: 0, availableBytes: FLOOR });
  assert.equal(tenths(figures(made)[0]), 5);
  look(made, { bytes: 12 * GB, minutes: 0 });
  assert.equal(tenths(figures(made)[0]), 9);
});

test("HEY-525: nothing goes back before a minute, then half each minute, and the last half gigabyte at once", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  look(made, { bytes: 0.4 * GB, minutes: 59 / 60 });
  assert.equal(tenths(figures(made)[0]), 4.5);
  look(made, { bytes: 0.4 * GB, minutes: 1 / 60 });
  assert.equal(tenths(figures(made)[0]), 2.7);
  look(made, { bytes: 0.4 * GB, minutes: 0 });
  assert.equal(tenths(figures(made)[0]), 2.7);
  look(made, { bytes: 0.4 * GB });
  assert.equal(tenths(figures(made)[0]), 1.8);
  look(made, { bytes: 0.4 * GB });
  assert.equal(tenths(figures(made)[0]), 1.3);
  look(made, { bytes: 0.4 * GB });
  assert.equal(tenths(figures(made)[0]), 0.9);
});

test("HEY-525: the parts of a command's scope count as its own", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  const scopes = [SCOPE, `${UNIT_A}-cmd-91-break-check.scope`];
  const samples = scopes.map((scope) => scopeSample({ unit: UNIT_A, scope, bytes: GB }));
  Object.assign(made.world, { sample: hostSample({ scopes: samples }) });
  made.desk.sweep();
  assert.equal(made.desk.leases()[0].peakBytes, 2 * GB);
});

test("HEY-525: a lease keeps its booking while its scope is not seen", () => {
  const made = madeUpDesk();
  const before = granted(asked(made.desk, run({ jobs: 4 }))).memoryBytes;
  passed(made.world, 5 * MINUTE);
  made.desk.sweep();
  assert.equal(figures(made)[0], before);
});

test("HEY-525: a lease keeps its booking when it is detached", () => {
  assert.equal(keptBooking({ jobs: 4, detached: true }), true);
});

test("HEY-525: a single command that names no memory gives back too", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ single: true }));
  for (const bytes of [0.1, 0.1, 0.1]) look(made, { bytes: bytes * GB });
  assert.equal(tenths(figures(made)[0]), 0.6);
});

test("HEY-525: an elastic lease keeps the lower figure through a share, which answers what it is allowed", () => {
  const made = madeUpDesk();
  const lease = granted(asked(made.desk, run({ jobs: 4, elastic: true })));
  assert.equal(lease.memoryBytes, 4 * GB);
  lookMinutes(made, 4);
  assert.deepEqual(figures(made).map(tenths), [0.9, 4]);
  const answer = made.desk.share({ pid: 1, name: "tests", at: lease.at, startedJobs: 4, perJobBytes: GB, running: 4, scope: SCOPE });
  assert.ok(answer.ok);
  const answered = answer.memoryBytes;
  assert.equal(tenths(answered), tenths(answer.jobs * GB));
  const bookedForAnswer = made.desk.leases()[0].memoryBytes;
  const elasticPart = present(made.desk.leases()[0].elastic, "the elastic part of the first lease");
  assert.equal(tenths(bookedForAnswer), tenths(answer.jobs * elasticPart.perJobBytes));
  const perJob = present(made.desk.leases()[0].elastic, "the elastic part of the first lease").perJobBytes;
  assert.equal(tenths(perJob * 10), 2.3);
});

test("HEY-525: a lease taken on by hold gives back when its holder says so, and keeps its booking when it does not", () => {
  const booked = [true, undefined].map((givesBack) => {
    const made = madeUpDesk();
    made.desk.hold({ pid: 1, name: "tests", scope: SCOPE, jobs: 4, memoryBytes: 4 * GB, at: 0, ...(givesBack !== undefined && { givesBack }) });
    lookMinutes(made, 6);
    return tenths(figures(made)[0]);
  });
  assert.deepEqual(booked, [0.9, 4]);
});

test("HEY-525: an elastic lease taken on by hold still gives back once its holder's share has corrected it", () => {
  const made = madeUpDesk();
  const elastic = { startedJobs: 4, perJobBytes: GB };
  made.desk.hold({ pid: 1, name: "tests", scope: SCOPE, jobs: 4, memoryBytes: 4 * GB, at: 0, givesBack: true, elastic });
  made.desk.share({ pid: 1, name: "tests", scope: SCOPE, at: 0, ...elastic, running: 4 });
  lookMinutes(made, 6);
  assert.equal(tenths(figures(made)[0]), 0.9);
});

test("HEY-525: a parked lease stays at nothing, and its minute starts anew once it resumes", () => {
  const resumed = [{ jobs: 4 }, { jobs: 4, elastic: true }].map(parkedAndResumed);
  assert.deepEqual(resumed, [[0, true, true], [0, true, true]]);
});

test("HEY-525: an elastic lease that grows has a minute for its new jobs before anything goes back", () => {
  const made = madeUpDesk();
  Object.assign(made.world, { state: { state: "busy", why: "load", quiet: 0 } });
  asked(made.desk, { pid: 2, name: "other", jobs: 8 });
  const lease = granted(asked(made.desk, run({ jobs: 8, elastic: true })));
  lookMinutes(made, 6);
  made.desk.release("lease-1");
  Object.assign(made.world, { state: { state: "calm", why: "nothing is stalling", quiet: 0 } });
  look(made, { bytes: 0.4 * GB, minutes: 0 });
  look(made, { bytes: 0.4 * GB, minutes: 1 });
  const before = made.desk.leases()[0];
  passed(made.world, 5 * MINUTE);
  const answer = made.desk.share({ pid: 1, name: "tests", scope: SCOPE, at: lease.at, startedJobs: lease.jobs, perJobBytes: GB, running: lease.jobs });
  assert.ok(answer.ok && answer.jobs > before.jobs, JSON.stringify(answer));
  const grown = figures(made)[0];
  look(made, { bytes: 0.4 * GB, minutes: 59 / 60 });
  assert.equal(figures(made)[0], grown);
  look(made, { bytes: 0.4 * GB, minutes: 1 / 60 });
  assert.equal(figures(made)[0] < grown, true);
});

/** The highest use and the booking of a command of `over` that used 5 GB once, a `minutes` after, having used 0.4 GB since. */
function peakedThenQuiet(over: Partial<Ask>, minutes: number): number[] {
  const made = madeUpDesk();
  asked(made.desk, run(over));
  look(made, { bytes: 5 * GB, minutes: 0 });
  lookMinutes(made, minutes);
  return [present(made.desk.leases()[0].peakBytes, "the highest use"), tenths(figures(made)[0])];
}

test("HEY-560: a booking is for the highest use for 3 minutes, and for good for an elastic lease", () => {
  assert.deepEqual(peakedThenQuiet({ jobs: 9 }, 2), [5 * GB, 6]);
  assert.ok(peakedThenQuiet({ jobs: 9 }, 8)[1] < 2);
  assert.deepEqual(peakedThenQuiet({ jobs: 9, elastic: true }, 8), [5 * GB, 6]);
});

test("HEY-525: nothing moves on a host that cannot be read", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  look(made, { bytes: 0.4 * GB, minutes: 0 });
  Object.assign(made.world, { sample: { unavailable: "no psi" } });
  passed(made.world, 5 * MINUTE);
  made.desk.sweep();
  assert.equal(figures(made)[0], 4.5 * GB);
});

test("HEY-525: a command with a history is booked at it, not at half a gigabyte a job", () => {
  const { desk, world } = madeUpDesk();
  Object.assign(world, { peaks: { "cmd:tests": [{ memoryBytes: 8 * GB, cores: 1, at: 0, jobs: 4 }] } });
  const lease = granted(asked(desk, run({ jobs: 4 })));
  assert.equal(tenths(lease.memoryBytes), 9.6);
});

test("HEY-525: an elastic lease that holds fewer jobs than it has held books their share of what the command used", () => {
  const made = madeUpDesk();
  const lease = granted(asked(made.desk, run({ jobs: 4, elastic: true })));
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  asked(made.desk, { pid: 2, name: "other", jobs: 8 });
  made.desk.share({ pid: 1, name: "tests", scope: SCOPE, at: lease.at, startedJobs: 4, perJobBytes: GB, running: 1 });
  const held = made.desk.leases()[0];
  lookMinutes(made, 6);
  const share = (0.9 * GB * held.jobs) / present(held.mostJobs, "the most jobs the held lease had");
  assert.equal(tenths(figures(made)[0]), tenths(share));
});

test("HEY-525: the minute of a lease taken on by hold starts at the hold, however old the command is", () => {
  const made = madeUpDesk();
  made.world.now = 10 * MINUTE;
  made.desk.hold({ pid: 1, name: "tests", scope: SCOPE, jobs: 4, memoryBytes: 4 * GB, at: 0, givesBack: true });
  look(made, { bytes: 0.4 * GB, minutes: 59 / 60 });
  assert.equal(figures(made)[0], 4 * GB);
});

test("HEY-525: a share that corrects a lease taken on by hold keeps the peak and the minute", () => {
  const made = madeUpDesk();
  const elastic = { startedJobs: 4, perJobBytes: GB };
  made.desk.hold({ pid: 1, name: "tests", scope: SCOPE, jobs: 4, memoryBytes: 4 * GB, at: 0, givesBack: true, elastic });
  look(made, { bytes: 2 * GB, minutes: 0 });
  made.desk.share({ pid: 1, name: "tests", scope: SCOPE, at: 0, ...elastic, running: 4 });
  const [{ peakBytes, stepAt }] = made.desk.leases() as [Lease];
  assert.deepEqual([peakBytes, stepAt], [2 * GB, 1000]);
});

test("HEY-525: only an ask that waits for memory is told who holds unused memory", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 9 }));
  look(made, { bytes: 0.4 * GB, minutes: 0 });
  asked(made.desk, { pid: 2, name: "reading", jobs: 12, wait: true, memoryBytes: GB });
  const [waiting] = made.desk.waiting();
  assert.deepEqual([waiting.reason.startsWith("waits for memory"), waiting.unused], [false, undefined]);
});

test("HEY-525: a lease whose scope is not seen is held back in full from the free memory", () => {
  const made = madeUpDesk();
  Object.assign(made.world, { sample: hostSample({ availableBytes: FLOOR + 8 * GB }) });
  const before = made.desk.budget(null).memoryBytes;
  asked(made.desk, run({ jobs: 2, memoryBytes: 2 * GB }));
  assert.equal(before - made.desk.budget(null).memoryBytes, 2 * GB);
});

test("HEY-525: exactly half a gigabyte above the figure goes back all at once", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 1 }));
  look(made, { bytes: 0 });
  assert.equal(figures(made)[0], 0.5 * GB);
});

test("HEY-525: a lease booked at all it may use is still allowed that once it has given back, and is booked up to it", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 1 }));
  look(made, { bytes: 0 });
  look(made, { bytes: 0.8 * GB, minutes: 0 });
  assert.deepEqual(figures(made), [GB, GB]);
});

test("HEY-525: an elastic lease that asks often and does not grow still gives back", () => {
  const made = madeUpDesk();
  const lease = granted(asked(made.desk, run({ jobs: 4, elastic: true })));
  Object.assign(made.world, { state: { state: "busy", why: "load", quiet: 0 } });
  asked(made.desk, { pid: 2, name: "other", jobs: 8 });
  const ask = { pid: 1, name: "tests", scope: SCOPE, at: lease.at, startedJobs: 4, perJobBytes: GB, running: 1 };
  made.desk.share(ask);
  for (const minutes of [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) {
    look(made, { bytes: 0.4 * GB, minutes });
    made.desk.share(ask);
  }
  const [{ elastic, jobs, mostJobs }] = made.desk.leases() as [Lease];
  assert.deepEqual([present(elastic, "the elastic part of the first lease").startedJobs, jobs < present(mostJobs, "the most jobs the first lease had"), tenths(present(elastic, "the elastic part of the first lease").perJobBytes * present(mostJobs, "the most jobs the first lease had"))], [4, true, 0.9]);
});

test("HEY-525: two commands that grow at the same look share the free memory, not each take all of it", () => {
  const made = madeUpDesk();
  asked(made.desk, run({ jobs: 4 }));
  asked(made.desk, run({ pid: 2, scope: OTHER_SCOPE, jobs: 4 }));
  for (const minutes of [1, 1, 1, 1]) lookAtBoth(made, { bytes: 0.1 * GB, minutes });
  for (const minutes of [0, 0]) lookAtBoth(made, { bytes: 3 * GB, minutes, availableBytes: FLOOR + 2.4 * GB });
  const booked = made.desk.leases().map((lease) => lease.memoryBytes);
  assert.deepEqual(booked.map(tenths), [3.4, 3]);
});

const check = (over: Partial<Ask> = {}) => run({ wide: true, jobs: 2, minJobs: 2, ...over });

test("HEY-658: a lone check waits while only its booking and not its room to grow is free", () => {
  const made = deskOfChecks(5);
  assert.equal(tenths(made.desk.budget(null).memoryBytes), 5);
  const answer = asked(made.desk, check()).answers[0];
  assert.match(answer?.ok === false ? answer.reason : "granted", /^waits for memory: needs about 5\.3 GB/);
  assert.equal(made.desk.leases().length, 0);
});

test("HEY-658: a lone check is granted where its room to grow is free too", () => {
  const made = deskOfChecks(5.4);
  const lease = granted(asked(made.desk, check()));
  assert.equal(tenths(lease.memoryBytes), 3.1);
});

/** The room for a second check beside a first, with `leasableGigabytes` then free. */
function secondBeside(leasableGigabytes: number) {
  const made = deskOfChecks(24);
  const first = granted(asked(made.desk, check()));
  const taken = present(first.allowedBytes, "the limit of the first check") + 2 * GB;
  const availableBytes = FLOOR + taken + leasableGigabytes * GB;
  Object.assign(made.world, { sample: hostSample({ availableBytes }) });
  assert.equal(tenths(made.desk.budget(null).memoryBytes), leasableGigabytes);
  return asked(made.desk, check({ pid: 2, scope: OTHER_SCOPE })).answers[0];
}

/** A desk with a history of `tests` that books it 3.1 GB and limits it at 5.3 GB, with `leasableGigabytes` that a lease may take. */
function deskOfChecks(leasableGigabytes: number): MadeDesk {
  const made = madeUpDesk();
  const peaks = [2.6, 2.6, 4.4].map((gigabytes) => ({ memoryBytes: gigabytes * GB, cores: 1, at: 0, jobs: 8 }));
  const availableBytes = FLOOR + (leasableGigabytes + 2) * GB;
  Object.assign(made.world, { peaks: { "cmd:tests": peaks }, sample: hostSample({ availableBytes }) });
  return made;
}


test("HEY-658: a second check needs only its booking, since the room to grow is held once", () => {
  const answer = secondBeside(3.2);
  assert.equal(answer?.ok === true ? tenths(answer.lease.memoryBytes) : answer?.reason, 3.1);
  const short = secondBeside(3);
  assert.match(short?.ok === false ? short.reason : "granted", /needs about 3\.1 GB/);
});

test("HEY-658: as many workers are started as fit with their room to grow", () => {
  const made = deskOfChecks(6);
  made.world.peaks = { "cmd:tests": [2.6, 2.6, 4.4].map((gigabytes) => ({ memoryBytes: gigabytes * GB, cores: 1, at: 0, jobs: 1 })) };
  const lease = granted(asked(made.desk, check({ jobs: 8, minJobs: 1 })));
  assert.equal(lease.elastic?.workers, 3);
});

test("HEY-658: a check that takes no fewer than its cores says it is short of memory for them with their room to grow", () => {
  const made = deskOfChecks(6);
  made.world.peaks = { "cmd:tests": [2.6, 2.6, 4.4].map((gigabytes) => ({ memoryBytes: gigabytes * GB, cores: 1, at: 0, jobs: 1 })) };
  const answer = asked(made.desk, check({ jobs: 8, minJobs: 8 })).answers[0];
  assert.match(answer?.ok === false ? answer.reason : "granted", /needs about 7\.0 GB/);
});

test("HEY-658: a check taken on again by hold books and may use what it did, and the difference is still held", () => {
  const first = deskOfChecks(24);
  const lease = granted(asked(first.desk, check()));
  const next = deskOfChecks(24);
  const { name, scope, jobs, memoryBytes, allowedBytes, at, givesBack, isLimitBooked, elastic } = lease;
  next.desk.hold({ pid: 1, name, scope, jobs, memoryBytes, allowedBytes, at, givesBack, isLimitBooked, elastic });
  const [held] = next.desk.leases() as [Lease];
  assert.deepEqual([held.memoryBytes, held.allowedBytes, held.startBytes, held.isLimitBooked], [lease.memoryBytes, lease.allowedBytes, lease.allowedBytes, true]);
  assert.equal(next.desk.budget(null).memoryBytes, first.desk.budget(null).memoryBytes);
});

test("HEY-658: the log says what a check that waits for something else first needs, its room to grow with it", () => {
  const made = deskOfChecks(5);
  Object.assign(made.world, { state: { state: "pressure", why: "made up", quiet: 0 } });
  asked(made.desk, check());
  assert.match(made.world.logged.join("\n"), /and for memory; it needs 5\.3 GB/);
});
