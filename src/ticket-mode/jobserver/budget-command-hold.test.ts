/** HEY-339: `atomaut budget` tries the board again before it estimates, and the board learns of every share that still runs */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { JOBS_ENV } from "./budget-arguments.ts";
import { command, GB, serveOn, silentBoard } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import type { HeldClock } from "./budget-command-hold.types.ts";
import { closedAfter, madeUpDesk, UNIT_A, until } from "./desk.test.support.ts";
import type { CommandDependencies } from "./index.types.ts";
import { NOT_ANSWERING } from "./share/budget-share.ts";
import { serveJobserver } from "./socket.ts";
import { connectJobserver } from "./socket/client.ts";

const shortPause = (): Promise<void> => new Promise((done) => setTimeout(done, 1));

test("HEY-339: a run started while the board is down is leased once it is up, with its jobs and memory, until it ends", async () => {
  const { deps, desk, path, world } = await command({ served: false });
  const made = { desk, world };
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    assert.equal(environment[JOBS_ENV], "3");
    await serveOn(path, made);
    await until(() => desk.leases().length === 1);
    assert.deepEqual(desk.leases().map(({ name, jobs, memoryBytes, scope }) => [name, jobs, memoryBytes, scope]), [["suite", 3, 3 * GB, `${UNIT_A}-cmd-771.scope`]]);
    assert.equal(desk.budget(null).jobs, 9, "12 less the 3 held");
    return 0;
  };
  assert.equal(await main(["run", "--name=suite", "--", "make"], { ...deps, run, pause: shortPause }), 0);
  await until(() => desk.leases().length === 0);
});

test("HEY-339: with no board the ask is tried 10 more times, and the journal gets one line with the name, the figures and why", async () => {
  const { deps, err } = await command({ served: false });
  const journal: string[] = [];
  const pauses: number[] = [];
  await main(["acquire", "--name=suite"], { ...deps, journal: (line) => void journal.push(line), pause: async (ms) => void pauses.push(ms) });
  assert.deepEqual(pauses, Array.from({ length: 10 }, () => 1000));
  assert.equal(journal.length, 1);
  assert.match(journal[0], /^local estimate for suite: 3 jobs, 3\.0 GB; the board did not answer: connect ENOENT .+, after 11 attempts in 0 s$/);
  assert.ok(err[0].includes("after 11 attempts"));
});

test("HEY-339: a board that comes up during the retries gives an ordinary lease, and no local estimate is said", async () => {
  const { deps, desk, world, err, path } = await command({ served: false });
  let pauses = 0;
  const pause = async (): Promise<void> => {
    if (++pauses === 3) await serveOn(path, { desk, world });
  };
  assert.equal(await main(["acquire", "--name=suite", "--jobs=2"], { ...deps, pause }), 0);
  assert.deepEqual(desk.leases().map(({ name, jobs }) => [name, jobs]), [["suite", 2]]);
  assert.ok(err.every((line) => !line.includes(NOT_ANSWERING)), err.join("\n"));
});

test("HEY-339: an ask that waits when the board restarts waits on the new one, however long it had waited", async () => {
  const { deps, desk, path, err, ran } = await command({ served: false });
  const first = await serveJobserver(path, desk);
  desk.acquire({ pid: 2, name: "other", jobs: 12 }, () => {});
  const clock = heldClock();
  const running = main(["run", "--name=suite", "--jobs=4", "--", "make"], { ...deps, pause: shortPause });
  await until(() => err.some((line) => line.includes("waiting")));
  clock.now = 180_000;
  const next = madeUpDesk();
  next.desk.acquire({ pid: 2, name: "other", jobs: 12 }, () => {});
  await first.close();
  await until(() => err.filter((line) => line.includes("waiting")).length === 1);
  await serveOn(path, next);
  await until(() => next.desk.waiting().length === 1);
  assert.equal(ran.length, 0);
  next.desk.release("lease-1");
  assert.equal(await running, 0);
  assert.ok(err.every((line) => !line.includes(NOT_ANSWERING)), err.join("\n"));
});

test("HEY-339: a board that never answers, whose first attempt used up the 10 s, gets exactly one retry", async () => {
  const { deps } = await command({ served: false });
  const { path } = await silentBoard();
  const clock = heldClock();
  const pauses: number[] = [];
  let attempts = 0;
  const connect = () => {
    attempts++;
    clock.now += 10_000;
    return connectJobserver(path, 20);
  };
  assert.equal(await main(["acquire", "--name=suite"], { ...deps, connect, pause: async (ms) => void pauses.push(ms) }), 0);
  assert.deepEqual([attempts, pauses], [2, [1000]]);
});

/** A clock that stands until the test under way moves it, read by `performance.now`. */
function heldClock(): HeldClock {
  const clock = { now: 0 };
  const real = performance.now.bind(performance);
  performance.now = () => clock.now;
  closedAfter(() => void (performance.now = real));
  return clock;
}

test("HEY-446: a restarted board is told what a booked run is allowed, by its holder's hold and by an elastic one's share", async () => {
  const { deps, desk, world, path } = await command({ served: false });
  const peaks = { "cmd:hey436": [4, 5, 4].map((gigabytes, at) => ({ memoryBytes: gigabytes * GB, cores: 4, at, jobs: 8 })) };
  world.peaks = peaks;
  const first = await serveJobserver(path, desk);
  const next = madeUpDesk();
  next.world.peaks = peaks;
  const run: CommandDependencies["run"] = async () => {
    await first.close();
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    assert.deepEqual(next.desk.leases().map((lease) => [lease.memoryBytes, lease.allowedBytes]), [[6 * GB, 16 * GB]]);
    const client = await connectJobserver(path);
    await client.share({ pid: 2, name: "other", at: 0, startedJobs: 2, perJobBytes: GB, allowedPerJobBytes: 3 * GB, running: 2 });
    client.close();
    assert.equal(next.desk.leases().find((lease) => lease.name === "other")?.allowedBytes, 6 * GB);
    return 0;
  };
  assert.equal(await main(["run", "--name=hey436", "--jobs=8", "--memory=16G", "--", "make"], { ...deps, run, pause: shortPause }), 0);
});

test("HEY-467: a restarted board is told what command a lease holds", async () => {
  const { deps, desk, path } = await command({ served: false });
  const first = await serveJobserver(path, desk);
  const next = madeUpDesk();
  const run: CommandDependencies["run"] = async () => {
    const before = desk.leases()[0].command;
    await first.close();
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    assert.match(present(before, "the command the lease held before"), /^\/work:\.:[0-9a-f]{16}$/);
    assert.equal(next.desk.leases()[0].command, before);
    return 0;
  };
  assert.equal(await main(["run", "--name=suite", "--", "make"], { ...deps, run, pause: shortPause }), 0);
});

test("HEY-525: a restarted board is told that what a command did not name goes back, by a share the board gave", async () => {
  const { deps, desk, path } = await command({ served: false });
  const first = await serveJobserver(path, desk);
  const next = madeUpDesk();
  const run: CommandDependencies["run"] = async () => {
    await first.close();
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    assert.equal(next.desk.leases()[0].givesBack, true);
    return 0;
  };
  assert.equal(await main(["run", "--name=suite", "--", "make"], { ...deps, run, pause: shortPause }), 0);
});

test("HEY-525: the same from a local estimate, and not for one that named memory", async () => {
  assert.deepEqual([await markAfterEstimate([]), await markAfterEstimate(["--memory=2G"])], [true, undefined]);
});

/** The mark of the lease a board takes on from a local estimate, for a run with the flags `named`. */
async function markAfterEstimate(named: readonly string[]): Promise<true | undefined> {
  const { deps, desk, world, path } = await command({ served: false });
  let marked: true | undefined;
  const run: CommandDependencies["run"] = async () => {
    await serveOn(path, { desk, world });
    await until(() => desk.leases().length === 1);
    marked = desk.leases()[0].givesBack;
    return 0;
  };
  assert.equal(await main(["run", "--name=suite", ...named, "--", "make"], { ...deps, run, pause: shortPause }), 0);
  return marked;
}

test("HEY-526: a board that was down is told the least of an elastic run, by its holder's hold", async () => {
  const { deps, path } = await command({ served: false });
  const next = madeUpDesk();
  const run: CommandDependencies["run"] = async () => {
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    assert.equal(next.desk.leases()[0].elastic?.least, 2);
    return 0;
  };
  assert.equal(await main(["run", "--name=check", "--elastic", "--jobs=8", "--min-jobs=2", "--", "make"], { ...deps, run, pause: shortPause }), 0);
});

test("HEY-616: a run started while the board is down with atomaut's own --jobs is held as such, so it lends once the board is up", async () => {
  const { deps, desk, path, world } = await command({ served: false });
  let held: boolean | undefined;
  const run: CommandDependencies["run"] = async () => {
    await serveOn(path, { desk, world });
    await until(() => desk.leases().length === 1);
    held = desk.leases()[0].ownJobs;
    return 0;
  };
  assert.equal(await main(["run", "--name=suite", "--own-jobs", "--jobs=3", "--", "make"], { ...deps, run, pause: shortPause }), 0);
  assert.equal(held, true);
});

test("HEY-634: a restarted board is told the --min-jobs of a run, by its holder's hold, so it books it that", async () => {
  const { deps, desk, path } = await command({ served: false });
  const first = await serveJobserver(path, desk);
  const next = madeUpDesk();
  const run: CommandDependencies["run"] = async () => {
    await first.close();
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    assert.deepEqual(next.desk.leases().map(({ jobs, lent, minJobs }) => [jobs, lent, minJobs]), [[3, 6, 3]]);
    return 0;
  };
  assert.equal(await main(["run", "--name=reading", "--jobs=9", "--min-jobs=3", "--", "make"], { ...deps, run, pause: shortPause }), 0);
});

test("HEY-634: the same from a local estimate", async () => {
  const { deps, desk, world, path } = await command({ served: false });
  let held: unknown;
  const run: CommandDependencies["run"] = async () => {
    await serveOn(path, { desk, world });
    await until(() => desk.leases().length === 1);
    held = desk.leases()[0].minJobs;
    return 0;
  };
  assert.equal(await main(["run", "--name=reading", "--jobs=3", "--min-jobs=1", "--", "make"], { ...deps, run, pause: shortPause }), 0);
  assert.equal(held, 1);
});

test("HEY-634: an --elastic run's local estimate tells no --min-jobs, which would book its lease it", async () => {
  const { deps, desk, world, path } = await command({ served: false });
  let held: unknown = "nothing";
  const run: CommandDependencies["run"] = async () => {
    await serveOn(path, { desk, world });
    await until(() => desk.leases().length === 1);
    held = desk.leases()[0].minJobs;
    return 0;
  };
  assert.equal(await main(["run", "--name=reading", "--elastic", "--jobs=3", "--min-jobs=1", "--", "make"], { ...deps, run, pause: shortPause }), 0);
  assert.equal(held, undefined);
});
