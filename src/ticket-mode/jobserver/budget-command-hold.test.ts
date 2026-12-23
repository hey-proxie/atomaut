// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a socket in a throwaway folder over a desk in memory; the command to run is never started
/** HEY-339: `atomaut budget` tries the board again before it estimates, and the board learns of every share that still runs */
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { test } from "node:test";
import { command, GB, serveOn } from "./budget-command.test.support.ts";
import { JOBS_ENV, main } from "./budget-command.ts";
import type { CommandDeps } from "./budget-host.ts";
import { NOT_ANSWERING } from "./budget-share.ts";
import { connectJobserver } from "./client.ts";
import { closedAfter, madeUpDesk, socketPath, UNIT_A, until } from "./desk.test.support.ts";
import { serveJobserver } from "./socket.ts";

const shortPause = (): Promise<void> => new Promise((done) => setTimeout(done, 1));

test("HEY-339: a run started while the board is down is leased once it is up, with its jobs and memory, until it ends", async () => {
  const { deps, desk, path, world } = await command({ served: false });
  const made = { desk, world };
  const run: CommandDeps["run"] = async (_argv, env) => {
    assert.equal(env[JOBS_ENV], "3");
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
  assert.deepEqual(pauses, Array<number>(10).fill(1000));
  assert.equal(journal.length, 1);
  assert.match(journal[0]!, /^local estimate for suite: 3 jobs, 3\.0 GB; the board did not answer: connect ENOENT .+, after 11 attempts in 0 s$/);
  assert.ok(err[0]!.includes("after 11 attempts"));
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
  const made = await command({ served: false });
  const { deps, desk, path, err, ran } = made;
  const first = await serveJobserver(path, desk);
  desk.acquire({ pid: 2, name: "other", jobs: 12 }, () => {});
  let clock = 0;
  const real = performance.now.bind(performance);
  performance.now = () => clock;
  closedAfter(() => void (performance.now = real));
  const running = main(["run", "--name=suite", "--jobs=4", "--", "make"], { ...deps, pause: shortPause });
  await until(() => err.some((line) => line.includes("waiting")));
  clock = 180_000;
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

/** The path of a board that takes each connection and never answers, until the test ends. */
async function silentBoard(): Promise<string> {
  const path = socketPath();
  const open = new Set<Socket>();
  const server = createServer((socket) => void open.add(socket.resume()));
  await new Promise<void>((done) => server.listen(path, done));
  closedAfter(() => {
    for (const socket of open) socket.destroy();
    server.close();
  });
  return path;
}

/** A clock that stands until the test under way moves it, read by `performance.now`. */
function heldClock(): { now: number } {
  const clock = { now: 0 };
  const real = performance.now.bind(performance);
  performance.now = () => clock.now;
  closedAfter(() => void (performance.now = real));
  return clock;
}

test("HEY-339: a board that never answers, whose first attempt used up the 10 s, gets exactly one retry", async () => {
  const { deps } = await command({ served: false });
  const path = await silentBoard();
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
