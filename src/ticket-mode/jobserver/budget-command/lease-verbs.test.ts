// @ts-check
/** HEY-143: `budget acquire`, `release` and `share` */
import assert from "node:assert/strict";
import { test } from "node:test";

import { command, GB, silentBoard } from "../budget-command.test.support.ts";
import { main } from "../budget-command.ts";
import { until } from "../desk.test.support.ts";
import { NOT_ANSWERING } from "../share/budget-share.ts";
import { connectJobserver } from "../socket/client.ts";
import { BOOKED_PEAKS, HEY436, LOCAL, SHORT, UNDER } from "./budget-hosts.test.support.ts";

test("HEY-143: acquire prints a lease that stays, and release gives it back", async () => {
  const { deps, desk, out } = await command();
  assert.equal(await main(["acquire", "--name=suite", "--jobs=3", "--memory=2G"], deps), 0);
  assert.deepEqual(out, ["lease-1"]);
  assert.deepEqual(desk.leases().map(({ name, jobs, memoryBytes, detached }) => [name, jobs, memoryBytes, detached]), [["suite", 3, 2 * GB, true]]);
  assert.equal(await main(["release", "lease-1"], deps), 0);
  assert.equal(desk.leases().length, 0);
  assert.equal(await main(["release", "lease-1"], deps), 1);
});

test("HEY-143: a refused acquire prints why and exits 1", async () => {
  const { deps, desk, world, out, err } = await command();
  world.state = { state: "pressure", why: "io full 11.0%", quiet: 0 };
  assert.equal(await main(["acquire", "--name=suite"], deps), 1);
  assert.deepEqual([out, desk.leases().length], [[], 0]);
  assert.match(err[0], /waits while the host is under pressure \(io full 11\.0%\)/);
});

test("HEY-143: with no board, acquire grants a local lease and release is nothing", async () => {
  const { deps, out, err } = await command({ served: false });
  assert.equal(await main(["acquire", "--name=suite"], deps), 0);
  assert.deepEqual(out, ["local"]);
  assert.match(err[0], LOCAL);
  assert.equal(await main(["release", "local"], deps), 0);
  assert.equal(await main(["release", "abc"], deps), 0);
});

test("HEY-143: a board that takes the connection and does not answer is left, the connection closed and the share local", async () => {
  const { deps, out, err } = await command({ served: false });
  const { path, open } = await silentBoard();
  assert.equal(await main(["acquire", "--name=suite"], { ...deps, connect: () => connectJobserver(path, 50) }), 0);
  assert.deepEqual(out, ["local"]);
  assert.match(err[0], LOCAL);
  await until(() => open.size === 0);
});

test("HEY-249: with no board on a short host, an ask that does not wait is refused", async () => {
  const { deps, out, err } = await command({ served: false });
  assert.equal(await main(["acquire", "--name=suite"], { ...deps, local: async () => SHORT }), 1);
  assert.deepEqual(out, []);
  assert.equal(err.at(-1), `budget: ${NOT_ANSWERING}; ${SHORT.reason}`);
});

test("HEY-291: with no board, share says the jobs the command started with", async () => {
  const { deps, out, err } = await command({ served: false, env: UNDER });
  assert.equal(await main(["share", "--running=2"], deps), 0);
  assert.deepEqual([out, err], [["3"], ["budget: board not answering: the 3 you started with"]]);
});

test("HEY-291: a board that refuses leaves the command the jobs it started with", async () => {
  const { deps, out, err, world } = await command({ env: UNDER });
  world.dead.add(1);
  assert.equal(await main(["share", "--running=2"], deps), 0);
  assert.deepEqual([out, err], [["3"], ["budget: board refused: no process 1: the 3 you started with"]]);
});

test("HEY-291: share outside any budget run exits 1 and prints nothing", async () => {
  const { deps, out, err } = await command();
  assert.equal(await main(["share", "--running=1"], deps), 1);
  assert.deepEqual([out, err], [[], ["budget: share is asked by a command inside budget run, and this is none"]]);
});

test("HEY-446: an acquired lease, whose holder says nothing of a cap, is booked at what it named", async () => {
  const { deps, world, desk } = await command();
  world.peaks = BOOKED_PEAKS;
  assert.equal(await main(["acquire", ...HEY436], deps), 0);
  assert.deepEqual(desk.leases().map((lease) => [lease.memoryBytes, lease.allowedBytes]), [[16 * GB, undefined]]);
});
